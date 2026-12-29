import {
  cpSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";

const PACKAGE_DIR = join(import.meta.dirname, "..");
const PLUGIN_DIR = join(PACKAGE_DIR, "..", "..");
const PLUGIN_SKILLS_DIR = join(PLUGIN_DIR, "skills");
const PLUGIN_SCRIPTS_DIR = join(PLUGIN_DIR, "scripts");
const SYNC_ENTRY = join(PLUGIN_SCRIPTS_DIR, "sync-skills.mjs");
const PACKAGE_INDEX = join(PACKAGE_DIR, "index.mjs");
const PACKED_SKILLS_DIR = join(PACKAGE_DIR, "skills");
const PACKED_SYNC_DIR = join(PACKAGE_DIR, "sync");
const RELATIVE_IMPORT_RE = /\bfrom\s+"(\.\.?\/[^"]+)"/g;

/**
 * @param {string} file
 * @returns {{ source: string, content: string, indexSpecifier: string | undefined }[]} `file` and every script it reaches by relative imports; throws on an import that leaves the plugin's scripts for anything but the package's own index
 */
function reachableScripts(file) {
  /** @type {Set<string>} */
  const seen = new Set();
  /** @type {{ source: string, content: string, indexSpecifier: string | undefined }[]} */
  const scripts = [];
  /** @type {string[]} */
  const pending = [file];
  for (const next of pending) {
    if (seen.has(next)) continue;
    seen.add(next);
    const content = readFileSync(next, "utf8");
    /** @type {string[]} */
    const indexSpecifiers = [];
    for (const [, specifier] of content.matchAll(RELATIVE_IMPORT_RE)) {
      const target = resolve(dirname(next), specifier);
      if (target === PACKAGE_INDEX) {
        indexSpecifiers.push(specifier);
        continue;
      }
      if (!target.startsWith(PLUGIN_SCRIPTS_DIR + sep))
        throw new Error(
          `${next} imports ${target}, outside ${PLUGIN_SCRIPTS_DIR}`,
        );
      pending.push(target);
    }
    if (indexSpecifiers.length > 1)
      throw new Error(`${next}: expected one import of the package index`);
    scripts.push({
      source: next,
      content,
      indexSpecifier: indexSpecifiers[0],
    });
  }
  return scripts;
}

/**
 * Copies `script` to `copy`, pointing its import of the package's own index at the index beside the copy.
 * @param {{ content: string, indexSpecifier: string | undefined }} script
 * @param {string} copy
 * @returns {void}
 */
function copyScript({ content, indexSpecifier }, copy) {
  mkdirSync(dirname(copy), { recursive: true });
  writeFileSync(
    copy,
    indexSpecifier === undefined
      ? content
      : content.replace(
          `"${indexSpecifier}"`,
          `"${relative(dirname(copy), PACKAGE_INDEX).split(sep).join("/")}"`,
        ),
  );
}

rmSync(PACKED_SKILLS_DIR, { recursive: true, force: true });
rmSync(PACKED_SYNC_DIR, { recursive: true, force: true });
if (!process.argv.includes("--clean")) {
  for (const name of readdirSync(PLUGIN_SKILLS_DIR))
    cpSync(join(PLUGIN_SKILLS_DIR, name), join(PACKED_SKILLS_DIR, name), {
      recursive: true,
    });
  for (const script of reachableScripts(SYNC_ENTRY))
    copyScript(
      script,
      join(PACKED_SYNC_DIR, relative(PLUGIN_SCRIPTS_DIR, script.source)),
    );
}
