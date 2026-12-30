import { join, relative, sep } from "node:path";

import { isDirectorySafe, readdirSafe } from "./safe-read.mjs";
import { compareText, splitSpec } from "./values.mjs";

/**
 * @typedef {object} CachedModule
 * @property {string} name The package name, scope included.
 * @property {string | null} version The version in the folder name, null for an unversioned folder.
 * @property {string} dir
 */

/**
 * Direct children of a package root: <root>/<pkg> and <root>/@scope/<pkg>.
 * @param {string} base
 * @returns {string[]}
 */
export function packagesIn(base) {
  /** @type {string[]} */
  const dirs = [];
  for (const entry of readdirSafe(base)) {
    if (entry.startsWith(".")) continue;
    const path = join(base, entry);
    if (!entry.startsWith("@")) dirs.push(path);
    else
      dirs.push(
        ...readdirSafe(path)
          .filter((e) => !e.startsWith("."))
          .map((e) => join(path, e)),
      );
  }
  return dirs;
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
  return packagesIn(cache)
    .filter(isDirectorySafe)
    .map((dir) => {
      const { name, version } = splitSpec(
        relative(cache, dir).split(sep).join("/"),
      );
      return { name, version: version ?? null, dir };
    })
    .sort(
      (a, b) =>
        compareText(a.name, b.name) ||
        byVersionDescending(a.version, b.version),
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
