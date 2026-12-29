import { join } from "node:path";

import { isDirectorySafe, readdirSafe } from "./safe-read.mjs";
import { compareText } from "./values.mjs";

/**
 * @typedef {object} CachedModule
 * @property {string} name The package name, scope included.
 * @property {string | null} version The version in the folder name, null for an unversioned folder.
 * @property {string} dir
 */

/**
 * @param {string} entry A folder name: `pkg` or `pkg@version`.
 * @returns {{ base: string, version: string | null }}
 */
function splitEntry(entry) {
  const at = entry.lastIndexOf("@");
  return at > 0
    ? { base: entry.slice(0, at), version: entry.slice(at + 1) }
    : { base: entry, version: null };
}

/**
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
function compareNumeric(a, b) {
  return a.localeCompare(b, "en", { numeric: true });
}

/**
 * @param {string | null} a
 * @param {string | null} b
 * @returns {number}
 */
function byVersionDescending(a, b) {
  if (a === null || b === null) return Number(a === null) - Number(b === null);
  const [coreA, preA] = a.split(/-(.*)/);
  const [coreB, preB] = b.split(/-(.*)/);
  const core = compareNumeric(coreB, coreA);
  if (core !== 0) return core;
  if (preA === undefined || preB === undefined)
    return Number(preA !== undefined) - Number(preB !== undefined);
  return compareNumeric(preB, preA);
}

/**
 * The folder where `ajs` installs the modules of the project at `root`.
 * @param {string} root
 * @returns {string}
 */
export function moduleCacheDir(root) {
  return join(root, ".antelope", "cache");
}

/**
 * Every module in `<root>/.antelope/cache`, the only place that knows the
 * layout: `<pkg>` or `<pkg>@<version>` (written by ajs since core 1.23.1),
 * under `@scope/` for a scoped package. The versions of a module are listed
 * from the highest down, then its unversioned folder.
 * @param {string} root
 * @returns {CachedModule[]}
 */
export function cachedModules(root) {
  const cache = moduleCacheDir(root);
  /** @type {CachedModule[]} */
  const modules = [];
  for (const entry of readdirSafe(cache)) {
    if (entry.startsWith(".")) continue;
    const path = join(cache, entry);
    if (!isDirectorySafe(path)) continue;
    if (!entry.startsWith("@")) {
      const { base, version } = splitEntry(entry);
      modules.push({ name: base, version, dir: path });
      continue;
    }
    for (const child of readdirSafe(path)) {
      if (child.startsWith(".")) continue;
      const dir = join(path, child);
      if (!isDirectorySafe(dir)) continue;
      const { base, version } = splitEntry(child);
      modules.push({ name: `${entry}/${base}`, version, dir });
    }
  }
  return modules.sort(
    (a, b) =>
      compareText(a.name, b.name) || byVersionDescending(a.version, b.version),
  );
}

/**
 * The cached folders of one module: the wanted version first, then the others
 * from the highest down, then an unversioned folder.
 * @param {string} root
 * @param {string} name
 * @param {string} [version]
 * @returns {string[]}
 */
export function cachedModuleDirs(root, name, version) {
  const pinned = version?.replace(/^v/, "");
  /** @param {CachedModule} m */
  const isPinned = (m) => m.version !== null && m.version === pinned;
  return cachedModules(root)
    .filter((m) => m.name === name)
    .sort((a, b) => Number(isPinned(b)) - Number(isPinned(a)))
    .map((m) => m.dir);
}
