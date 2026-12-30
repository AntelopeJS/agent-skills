import {
  cpSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";

import manifest from "../package.json" with { type: "json" };

const PACKAGE_DIR = join(import.meta.dirname, "..");
const PLUGIN_SCRIPTS_DIR = join(PACKAGE_DIR, "..", "..", "scripts");
const PACKAGE_INDEX = join(PACKAGE_DIR, "index.mjs");
const PACKED_SKILLS_DIR = join(PACKAGE_DIR, "skills");
const PACKED_SYNC_DIR = join(PACKAGE_DIR, "sync");
const RELATIVE_IMPORT_RE = /(?<=\bfrom\s+")\.\.?\/[^"]+(?=")/g;

const sources = manifest.packedFrom.map((path) => join(PACKAGE_DIR, path));

/**
 * Copies a plugin script into `sync/`, pointing its import of the package's own index at the index beside the copy.
 * Throws on a relative import of any other file `packedFrom` does not name, which the tarball would lack.
 * @param {string} script
 * @returns {void}
 */
function copyScript(script) {
  const copy = join(PACKED_SYNC_DIR, relative(PLUGIN_SCRIPTS_DIR, script));
  const content = readFileSync(script, "utf8").replace(
    RELATIVE_IMPORT_RE,
    (specifier) => {
      const target = resolve(dirname(script), specifier);
      if (target === PACKAGE_INDEX)
        return relative(dirname(copy), PACKAGE_INDEX).split(sep).join("/");
      if (!sources.includes(target))
        throw new Error(
          `${script} imports ${target}, which packedFrom in package.json does not name`,
        );
      return specifier;
    },
  );
  mkdirSync(dirname(copy), { recursive: true });
  writeFileSync(copy, content);
}

rmSync(PACKED_SKILLS_DIR, { recursive: true, force: true });
rmSync(PACKED_SYNC_DIR, { recursive: true, force: true });
if (!process.argv.includes("--clean")) {
  for (const source of sources) {
    if (source.startsWith(PLUGIN_SCRIPTS_DIR + sep)) copyScript(source);
    else
      cpSync(source, join(PACKAGE_DIR, basename(source)), { recursive: true });
  }
}
