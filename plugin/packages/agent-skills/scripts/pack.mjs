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
const WORKFLOW_SKILL_RE = /^dms-/;
const RELATIVE_IMPORT_RE = /\bfrom\s+"(\.\.?\/[^"]+)"/g;

/**
 * @param {string} file
 * @returns {string[]} the absolute paths of the files `file` imports by relative path
 */
function relativeImports(file) {
  return [...readFileSync(file, "utf8").matchAll(RELATIVE_IMPORT_RE)].map(
    (match) => resolve(dirname(file), match[1]),
  );
}

/**
 * @param {string} file
 * @returns {string[]} `file` and every script it reaches by relative imports; throws on an import that leaves the plugin's scripts for anything but the package's own index
 */
function reachableScripts(file) {
  /** @type {Set<string>} */
  const found = new Set();
  /** @type {string[]} */
  const pending = [file];
  for (const next of pending) {
    if (found.has(next)) continue;
    found.add(next);
    for (const target of relativeImports(next)) {
      if (target === PACKAGE_INDEX) continue;
      if (!target.startsWith(PLUGIN_SCRIPTS_DIR + sep))
        throw new Error(
          `${next} imports ${target}, outside ${PLUGIN_SCRIPTS_DIR}`,
        );
      pending.push(target);
    }
  }
  return [...found];
}

/**
 * Copies `source` to `copy`, pointing its import of the package's own index at the index beside the copy.
 * @param {string} source
 * @param {string} copy
 * @returns {void}
 */
function copyScript(source, copy) {
  const content = readFileSync(source, "utf8");
  const specifiers = [...content.matchAll(RELATIVE_IMPORT_RE)]
    .map((match) => match[1])
    .filter(
      (specifier) => resolve(dirname(source), specifier) === PACKAGE_INDEX,
    );
  const [specifier, ...extra] = specifiers;
  if (specifier !== undefined && extra.length > 0)
    throw new Error(`${source}: expected one import of the package index`);
  mkdirSync(dirname(copy), { recursive: true });
  writeFileSync(
    copy,
    specifier === undefined
      ? content
      : content.replace(
          `"${specifier}"`,
          `"${relative(dirname(copy), PACKAGE_INDEX).split(sep).join("/")}"`,
        ),
  );
}

rmSync(PACKED_SKILLS_DIR, { recursive: true, force: true });
rmSync(PACKED_SYNC_DIR, { recursive: true, force: true });
if (!process.argv.includes("--clean")) {
  for (const name of readdirSync(PLUGIN_SKILLS_DIR).filter((entry) =>
    WORKFLOW_SKILL_RE.test(entry),
  ))
    cpSync(join(PLUGIN_SKILLS_DIR, name), join(PACKED_SKILLS_DIR, name), {
      recursive: true,
    });
  for (const script of reachableScripts(SYNC_ENTRY))
    copyScript(
      script,
      join(PACKED_SYNC_DIR, relative(PLUGIN_SCRIPTS_DIR, script)),
    );
}
