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
 * The subpaths an interface package names: the keys of its `exports`, each
 * `*` key standing for the files directly behind it, or those of its
 * `typesVersions` when it has no `exports`.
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
  const keys = entriesOf(entry.pkg.exports).map(([key]) => key);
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
        if (isDirectorySafe(join(dir, e)) && !groups.has(e))
          groups.set(e, `interfaces/${e}`);
      }
    }
  }
  return [...groups].map(([name, sub]) => ({ name, sub }));
}

/**
 * The importable parts of one host interface group: every .d.ts under its dir
 * (depth-limited), as { subpath, import, dts } with the index folded to '.'.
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
  return parts.sort((a, b) =>
    a.subpath === "."
      ? -1
      : b.subpath === "."
        ? 1
        : a.subpath.localeCompare(b.subpath),
  );
}

const DECL_RE =
  /^export\s+(?:declare\s+)?(?:default\s+)?(?:abstract\s+)?(class|interface|type|enum|const|function|namespace|let|var)\s+([A-Za-z0-9_]+)/;
const DEFAULT_RE = /^export\s+default\s+([A-Za-z0-9_]+)\s*;/;
const REEXPORT_RE = /^export\s*\{([^}]*)\}\s*(?:from\b|;)/;
/**
 * `export * from "./form"` / `export * as NS from "./x"` — barrel index files
 * (e.g. a group's index) aggregate their parts this way; surface the source so
 * the index isn't reported as empty.
 */
const REEXPORT_STAR_RE =
  /^export\s+\*\s+(?:as\s+([A-Za-z0-9_]+)\s+)?from\s*["']([^"']+)["']/;

/**
 * @param {string} token
 * @returns {string}
 */
function reexportName(token) {
  const aliased = token.match(/\bas\s+([A-Za-z0-9_]+)/);
  if (aliased) return aliased[1];
  return token.replace(/^type\s+/, "").trim();
}

/**
 * Lightweight symbol extraction from a .d.ts (no TS dependency).
 * @param {string} dtsPath
 * @returns {{ kind: string, name: string }[]}
 */
export function exportedSymbols(dtsPath) {
  if (!dtsPath || !existsSync(dtsPath)) return [];
  /** @type {{ kind: string, name: string }[]} */
  const out = [];
  /** @type {Set<string>} */
  const seen = new Set();
  /**
   * @param {string} kind
   * @param {string} name
   */
  const push = (kind, name) => {
    if (!name) return;
    const key = `${kind} ${name}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ kind, name });
  };
  for (const line of readFileSync(dtsPath, "utf8").split("\n")) {
    const decl = line.match(DECL_RE);
    if (decl) {
      push(decl[1], decl[2]);
      continue;
    }
    const def = line.match(DEFAULT_RE);
    if (def) {
      push("default", def[1]);
      continue;
    }
    const re = line.match(REEXPORT_RE);
    if (re) {
      for (const token of re[1].split(",")) {
        const name = reexportName(token);
        if (name) push("re-export", name);
      }
      continue;
    }
    const star = line.match(REEXPORT_STAR_RE);
    if (star)
      push(
        "re-export",
        star[1] ? `${star[1]} (* from ${star[2]})` : `* from ${star[2]}`,
      );
  }
  return out;
}
