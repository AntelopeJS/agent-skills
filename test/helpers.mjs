import {
  chmodSync,
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  symlinkSync,
  rmSync,
} from "node:fs";
import { join, dirname, relative } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";

/** @typedef {import("../scripts/lib/dataset.mjs").EvalCase} EvalCase */
/** @typedef {import("../scripts/lib/dataset.mjs").EvalExpect} EvalExpect */
/** @typedef {import("../scripts/lib/model.mjs").RequestSkill} RequestSkill */

/**
 * What `caseOf` lets a test change: the fields of a case besides its id and
 * skills, with `expect` merged over `{ skills }`.
 * @typedef {object} CaseOverrides
 * @property {EvalCase["style"]} [style]
 * @property {string} [prompt]
 * @property {Partial<EvalExpect>} [expect]
 */

/**
 * What `skillOf` lets a test change in a corpus skill.
 * @typedef {object} SkillOverrides
 * @property {string} [content]
 * @property {string} [dir]
 */

const SCRIPTS_DIR = join(import.meta.dirname, "..", "plugin", "scripts");
/** @type {string | undefined} */
let tempRoot;

/**
 * Creates a temporary folder under one per-process root that is removed on exit.
 * @returns {string}
 */
export function makeTempDir() {
  if (!tempRoot) {
    tempRoot = mkdtempSync(join(tmpdir(), "ajs-plugin-test-"));
    process.once("exit", () => {
      if (tempRoot) rmSync(tempRoot, { recursive: true, force: true });
    });
  }
  return mkdtempSync(join(tempRoot, "case-"));
}

/**
 * @param {string} dir
 * @returns {void}
 */
export function removeDir(dir) {
  rmSync(dir, { recursive: true, force: true });
}

/**
 * @param {string} path
 * @param {string} content
 * @returns {void}
 */
export function writeFile(path, content) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

/**
 * @param {string} path
 * @param {string[]} lines
 * @returns {string}
 */
export function writeExecutable(path, lines) {
  writeFile(path, `${lines.join("\n")}\n`);
  chmodSync(path, 0o755);
  return path;
}

/**
 * @param {string} path
 * @param {unknown} value
 * @returns {void}
 */
export function writeJson(path, value) {
  writeFile(path, `${JSON.stringify(value, null, 2)}\n`);
}

/**
 * Writes a consumer project with one package installed in `node_modules`.
 * @param {string} root
 * @param {string} name
 * @param {Record<string, unknown>} manifest
 * @param {Record<string, string>} files
 * @returns {string} the installed package directory
 */
export function writeInstalledPackage(root, name, manifest, files) {
  writeJson(join(root, "package.json"), {
    name: "consumer",
    dependencies: { [name]: "^1.0.0" },
  });
  const dir = join(root, "node_modules", ...name.split("/"));
  writeJson(join(dir, "package.json"), { name, version: "1.0.0", ...manifest });
  for (const [file, content] of Object.entries(files))
    writeFile(join(dir, file), content);
  return dir;
}

/**
 * @param {string} target
 * @param {string} path
 * @returns {void}
 */
export function link(target, path) {
  mkdirSync(dirname(path), { recursive: true });
  symlinkSync(relative(dirname(path), target), path);
}

/**
 * Writes a package declaring `antelopeJs.skills` with one SKILL.md per skill name.
 * @param {string} dir
 * @param {string} name
 * @param {string[]} skills
 * @param {string} [version]
 * @returns {void}
 */
export function writeSkillPackage(dir, name, skills, version = "1.0.0") {
  writeJson(join(dir, "package.json"), {
    name,
    version,
    antelopeJs: { skills: ["./skills"] },
  });
  for (const skill of skills) {
    writeFile(
      join(dir, "skills", skill, "SKILL.md"),
      `---\nname: ${skill}\ndescription: test\n---\n`,
    );
  }
}

/**
 * @param {string} dir
 * @returns {void}
 */
export function writeAntelopeConfig(dir) {
  writeFile(join(dir, "antelope.config.ts"), "export default {};\n");
}

/**
 * @param {string} script
 * @param {string} cwd
 * @param {string[]} [args]
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {string}
 */
export function runScript(script, cwd, args = [], env = process.env) {
  const stdout = execFileSync(
    process.execPath,
    [join(SCRIPTS_DIR, script), ...args],
    {
      cwd,
      env,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  return stdout;
}

/**
 * A corpus skill as `loadCorpus` returns it.
 * @param {string} name
 * @param {SkillOverrides} [extra]
 * @returns {RequestSkill & { dir: string }}
 */
export function skillOf(name, extra = {}) {
  return {
    name,
    description: `${name} description`,
    content: `Body of ${name}.`,
    dir: "/nowhere",
    ...extra,
  };
}

/**
 * A trigger case expecting `skills`.
 * @param {string} id
 * @param {string[]} skills
 * @param {CaseOverrides} [extra]
 * @returns {EvalCase}
 */
export function caseOf(id, skills, extra = {}) {
  const { expect = {}, ...rest } = extra;
  return {
    id,
    area: "dms",
    style: "clean",
    prompt: `prompt of ${id}`,
    expect: { skills, ...expect },
    ...rest,
  };
}
