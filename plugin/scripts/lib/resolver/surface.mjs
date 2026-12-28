import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import {
  entryDts,
  exportsMap,
  patternMatches,
  typesTarget,
} from "../package-exports.mjs";
import { insidePackage } from "../safe-read.mjs";
import { isRecord } from "../values.mjs";
import {
  baseUrlOf,
  entriesOf,
  isDirectorySafe,
  nameOf,
  shortModuleName,
} from "./support.mjs";

/**
 * @typedef {import("./support.mjs").PackageEntry} PackageEntry
 */

/**
 * @typedef {object} InterfacePart One importable `.d.ts` of an interface.
 * @property {string} subpath
 * @property {string} import
 * @property {string} dts
 */

/**
 * @param {PackageEntry} entry
 * @returns {string[]}
 */
function subpathKeys({ dir, pkg }) {
  if (pkg.exports == null) {
    const versions = pkg.typesVersions;
    const mapped = isRecord(versions) ? versions["*"] : undefined;
    const keys = entriesOf(mapped).map(([key]) => key);
    return [".", ...keys.filter((key) => !key.includes("*"))];
  }
  return Object.entries(exportsMap(pkg.exports)).flatMap(([key, target]) =>
    key.includes("*")
      ? patternMatches(dir, typesTarget(target))
          .filter(
            (name) =>
              name !== "index" &&
              !name.includes("/") &&
              !name.includes(".test"),
          )
          .map((name) => key.replace("*", () => name))
      : [key],
  );
}

/**
 * The declarations behind one subpath of an interface package, resolved as
 * Node resolves the import. A `*` key matches any text, slashes included, so
 * this reaches nested files that {@link subpaths} does not list.
 * @param {PackageEntry} entry
 * @param {string} sub `.`, or a subpath without its leading `./`.
 * @returns {InterfacePart | undefined}
 */
export function packagePart(entry, sub) {
  if (sub.split("/").includes("..")) return undefined;
  const { dts } = entryDts(entry.dir, entry.pkg, sub === "." ? "" : sub);
  if (!dts || !insidePackage(entry.dir, dts)) return undefined;
  const name = nameOf(entry.pkg);
  return { subpath: sub, import: sub === "." ? name : `${name}/${sub}`, dts };
}

/**
 * All importable subpaths of an interface PACKAGE (kind 1), each mapped to the
 * .d.ts it resolves to.
 * @param {PackageEntry} entry
 * @returns {InterfacePart[]}
 */
export function subpaths(entry) {
  const names = subpathKeys(entry).map((key) => key.replace(/^\.\//, ""));
  return [...new Set(names)]
    .flatMap((name) => packagePart(entry, name) ?? [])
    .sort((a, b) =>
      a.subpath === "."
        ? -1
        : b.subpath === "."
          ? 1
          : a.subpath.localeCompare(b.subpath),
    );
}

/**
 * The interface "groups" a host package exposes: a directory under
 * `<baseUrl>/interfaces/<group>` (or the singular `<baseUrl>/interface`). Returns
 * [{ name, sub }] where `sub` is the import subpath of the group's entry point.
 * @param {PackageEntry} entry
 * @returns {{ name: string, sub: string }[]}
 */
export function dmsGroups(entry) {
  /** @type {Map<string, string>} */
  const groups = new Map();
  const targets = new Map(
    entriesOf(entry.pkg.exports).map(([key, target]) => [
      key,
      typesTarget(target),
    ]),
  );
  const keys = [...targets.keys()].filter((key) => targets.get(key) !== null);
  for (const key of keys) {
    if (key === "." || key === "./package.json") continue;
    const sub = key.replace(/^\.\//, "");
    if (sub === "interface") {
      groups.set(shortModuleName(nameOf(entry.pkg)), "interface");
      continue;
    }
    const m = sub.match(/^interfaces\/([^/*]+)/);
    if (m && !groups.has(m[1])) groups.set(m[1], `interfaces/${m[1]}`);
  }
  if (keys.some((k) => k.startsWith("./interfaces/") && k.includes("*"))) {
    const dir = join(entry.dir, baseUrlOf(entry.pkg), "interfaces");
    if (insidePackage(entry.dir, dir) && isDirectorySafe(dir)) {
      for (const e of readdirSync(dir)) {
        if (
          isDirectorySafe(join(dir, e)) &&
          !groups.has(e) &&
          targets.get(`./interfaces/${e}`) !== null
        )
          groups.set(e, `interfaces/${e}`);
      }
    }
  }
  return [...groups].map(([name, sub]) => ({ name, sub }));
}

/**
 * The importable parts of one host interface group: every .d.ts under its dir
 * (depth-limited), as { subpath, import, dts } with the index folded to '.',
 * and every export under the group that leads to a file elsewhere.
 * @param {PackageEntry} entry
 * @param {string} groupSub
 * @returns {InterfacePart[]}
 */
export function dmsGroupParts(entry, groupSub) {
  const base = baseUrlOf(entry.pkg);
  const root = join(entry.dir, base, groupSub);
  /** @type {InterfacePart[]} */
  const parts = [];
  /**
   * @param {string} dir
   * @param {string} rel
   * @param {number} depth
   * @returns {void}
   */
  const walk = (dir, rel, depth) => {
    if (!insidePackage(entry.dir, dir) || !isDirectorySafe(dir)) return;
    for (const f of readdirSync(dir).sort()) {
      const full = join(dir, f);
      if (isDirectorySafe(full)) {
        if (depth > 0) walk(full, rel ? `${rel}/${f}` : f, depth - 1);
        continue;
      }
      if (!f.endsWith(".d.ts") || f.includes(".test")) continue;
      if (!insidePackage(entry.dir, full)) continue;
      const name = f.slice(0, -".d.ts".length);
      const relPart = name === "index" ? rel : rel ? `${rel}/${name}` : name;
      const subpath = relPart || ".";
      parts.push({
        subpath,
        import:
          subpath === "."
            ? `${nameOf(entry.pkg)}/${groupSub}`
            : `${nameOf(entry.pkg)}/${groupSub}/${subpath}`,
        dts: full,
      });
    }
  };
  walk(root, "", 2);
  const exported = subpathKeys(entry)
    .map((key) => key.replace(/^\.\//, ""))
    .filter((sub) => sub.startsWith(`${groupSub}/`));
  for (const sub of new Set([groupSub, ...exported])) {
    const part = packagePart(entry, sub);
    const subpath = sub.slice(groupSub.length + 1) || ".";
    if (part && !parts.some((known) => known.subpath === subpath))
      parts.push({ ...part, subpath });
  }
  return parts.sort((a, b) =>
    a.subpath === "."
      ? -1
      : b.subpath === "."
        ? 1
        : a.subpath.localeCompare(b.subpath),
  );
}

const DECL_RE =
  /^export\s+(?:declare\s+)?(?:default\s+)?(?:abstract\s+)?(?:const\s+(?=enum\b))?(class|interface|type|enum|const|function|namespace|let|var|import)\s+([\w$]+)/gm;
const DEFAULT_RE = /^export\s+(default)\s+([\w$]+)\s*;/gm;
const REEXPORT_RE = /^export\s+(?:type\s+)?\{([^}]*)\}/gm;
/**
 * `export * from "./form"` / `export * as NS from "./x"` — barrel index files
 * (e.g. a group's index) aggregate their parts this way; surface the source so
 * the index isn't reported as empty.
 */
const REEXPORT_STAR_RE =
  /^export\s+(?:type\s+)?\*\s+(?:as\s+([\w$]+)\s+)?from\s*["']([^"']+)["']/gm;

/**
 * @param {string} list The names between the braces of an `export { … }`.
 * @returns {string[]}
 */
function reexportNames(list) {
  return list
    .split(",")
    .map((token) => token.trim().replace(/^type\s+/, ""))
    .map((token) => token.match(/\bas\s+([\w$]+)$/)?.[1] ?? token)
    .filter(Boolean);
}

/**
 * Lightweight symbol extraction from a .d.ts (no TS dependency).
 * @param {string} dtsPath
 * @returns {{ kind: string, name: string }[]}
 */
export function exportedSymbols(dtsPath) {
  if (!dtsPath || !existsSync(dtsPath)) return [];
  const text = readFileSync(dtsPath, "utf8");
  const found = [
    ...[DECL_RE, DEFAULT_RE].flatMap((re) =>
      [...text.matchAll(re)].map(({ index, 1: kind, 2: name }) => ({
        index,
        kind,
        name,
      })),
    ),
    ...[...text.matchAll(REEXPORT_RE)].flatMap(({ index, 1: list }) =>
      reexportNames(list).map((name) => ({ index, kind: "re-export", name })),
    ),
    ...[...text.matchAll(REEXPORT_STAR_RE)].map(
      ({ index, 1: alias, 2: source }) => ({
        index,
        kind: "re-export",
        name: alias ? `${alias} (* from ${source})` : `* from ${source}`,
      }),
    ),
  ].sort((a, b) => a.index - b.index);
  const unique = new Map(
    found.map(({ kind, name }) => [`${kind} ${name}`, { kind, name }]),
  );
  return [...unique.values()];
}
