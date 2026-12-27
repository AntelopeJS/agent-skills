import { existsSync, readdirSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";

import { insidePackage, isDirectorySafe } from "./safe-read.mjs";
import { isRecord, isText } from "./values.mjs";

const TYPE_CONDITIONS = ["types", "import", "require", "node", "default"];
const PATTERN_SCAN_DEPTH = 6;
const DTS_RE = /\.d\.[mc]?ts$/;
const TS_RE = /\.[mc]?ts$/;

/**
 * The path an `exports` target gives a type reader, taking the first condition
 * of `types`, `import`, `require`, `node`, `default` that the target holds.
 * @param {unknown} target
 * @returns {string | null}
 */
export function typesTarget(target) {
  if (isText(target) || target === null) return target;
  if (Array.isArray(target))
    return target.map(typesTarget).find(isText) ?? null;
  if (!isRecord(target)) return null;
  const condition = TYPE_CONDITIONS.find((key) => target[key] !== undefined);
  return condition ? typesTarget(target[condition]) : null;
}

/**
 * The `exports` field as a map of subpaths; a string, an array or a conditions
 * object is the target of `.`.
 * @param {unknown} exports
 * @returns {Record<string, unknown>}
 */
export function exportsMap(exports) {
  if (
    isRecord(exports) &&
    !Array.isArray(exports) &&
    Object.keys(exports).every((key) => key.startsWith("."))
  )
    return exports;
  return { ".": exports };
}

/**
 * The target of the most specific `*` pattern matching `key`, as Node picks
 * it: the longest text before the `*`, then the longest pattern.
 * @param {Record<string, unknown>} map
 * @param {string} key
 * @returns {string | null}
 */
function matchPattern(map, key) {
  const [best] = Object.keys(map)
    .filter((pattern) => {
      const [prefix, suffix, ...rest] = pattern.split("*");
      return (
        suffix !== undefined &&
        rest.length === 0 &&
        key.length >= pattern.length &&
        key.startsWith(prefix) &&
        key.endsWith(suffix)
      );
    })
    .sort((a, b) => b.indexOf("*") - a.indexOf("*") || b.length - a.length);
  if (best === undefined) return null;
  const [prefix, suffix] = best.split("*");
  const captured = key.slice(prefix.length, key.length - suffix.length);
  return typesTarget(map[best])?.replaceAll("*", () => captured) ?? null;
}

/**
 * The declaration file `path` stands for: itself when it is TypeScript, else
 * the declarations beside the script or in the directory it names.
 * @param {string} path
 * @returns {string | null}
 */
export function declarationAt(path) {
  const base = path.replace(/\.[mc]?[jt]s$/, "");
  const candidates = DTS_RE.test(path)
    ? [path]
    : [
        ...(TS_RE.test(path) ? [path] : []),
        `${base}.d.ts`,
        `${base}.d.mts`,
        `${base}.d.cts`,
        join(base, "index.d.ts"),
      ];
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

/**
 * @param {string} dir
 * @param {Record<string, unknown>} pkg
 * @param {string} subpath
 * @returns {string | null}
 */
function legacyEntry(dir, pkg, subpath) {
  if (!subpath) {
    const declared = [pkg.types, pkg.typings, pkg.main].find(isText);
    return declarationAt(join(dir, declared ?? "index.js"));
  }
  const typesVersions = pkg.typesVersions;
  const star = isRecord(typesVersions) ? typesVersions["*"] : undefined;
  const mapped = typesTarget(isRecord(star) ? star[subpath] : undefined);
  return (
    (mapped ? declarationAt(join(dir, mapped)) : null) ??
    declarationAt(join(dir, subpath))
  );
}

/**
 * `{ dts }` for the subpath, `{ dts: null }` when untyped, `{ missing: true }`
 * when the package does not export it.
 * @param {string} dir
 * @param {Record<string, unknown>} pkg
 * @param {string} subpath Without its leading `./`, empty for the package itself.
 * @returns {{ dts?: string | null, missing?: boolean }}
 */
export function entryDts(dir, pkg, subpath) {
  if (pkg.exports == null) return { dts: legacyEntry(dir, pkg, subpath) };
  const map = exportsMap(pkg.exports);
  const key = subpath ? `./${subpath}` : ".";
  const target = Object.hasOwn(map, key)
    ? typesTarget(map[key])
    : matchPattern(map, key);
  return target === null
    ? { missing: true }
    : { dts: declarationAt(join(dir, target)) };
}

/**
 * @param {string} dir
 * @param {number} [depth]
 * @returns {string[]}
 */
function filesUnder(dir, depth = PATTERN_SCAN_DEPTH) {
  if (depth === 0 || !isDirectorySafe(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.name !== "node_modules")
    .flatMap((entry) =>
      entry.isDirectory()
        ? filesUnder(join(dir, entry.name), depth - 1)
        : [join(dir, entry.name)],
    );
}

/**
 * @param {string} path
 * @returns {string}
 */
function withDotSlash(path) {
  return path.startsWith("./") ? path : `./${path}`;
}

/**
 * What `*` stands for in each file of the package that a pattern target reaches.
 * @param {string} dir
 * @param {string | null} target
 * @returns {string[]}
 */
export function patternMatches(dir, target) {
  if (!target?.includes("*")) return [];
  const [prefix, suffix] = withDotSlash(target).split("*");
  const start = join(dir, prefix);
  const root = prefix.endsWith("/") ? start : dirname(start);
  if (!insidePackage(dir, root)) return [];
  return filesUnder(root)
    .map((file) => withDotSlash(relative(dir, file).split(sep).join("/")))
    .filter(
      (file) =>
        file.length > prefix.length + suffix.length &&
        file.startsWith(prefix) &&
        file.endsWith(suffix),
    )
    .map((file) => file.slice(prefix.length, file.length - suffix.length));
}
