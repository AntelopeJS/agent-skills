import { test, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

import {
  makeTempDir,
  removeDir,
  writeAntelopeConfig,
  writeFile,
  writeSkillPackage,
} from "./helpers.mjs";
import { fieldOf } from "../plugin/scripts/lib/safe-read.mjs";
import { isText } from "../plugin/scripts/lib/values.mjs";

const PACKAGE_DIR = join(
  import.meta.dirname,
  "..",
  "plugin",
  "packages",
  "agent-skills",
);
const WORKFLOW_SKILLS = [
  "dms-best-practices",
  "dms-builder-mcp",
  "dms-external-database",
  "dms-mockup",
  "dms-mockup-build",
  "dms-page-design",
  "dms-pages",
];
const OTHER_PLUGIN_SKILLS = [
  "interface",
  "new-module",
  "skills",
  "sync-skills",
];
const work = makeTempDir();

after(() => removeDir(work));

/**
 * @param {unknown} value
 * @param {string} key
 * @returns {string}
 */
function textField(value, key) {
  const field = fieldOf(value, key);
  assert.ok(isText(field), key);
  return field;
}

/** @returns {string} the tarball's path */
function pack() {
  const output = execFileSync(
    "npm",
    ["pack", "--json", "--pack-destination", work],
    { cwd: PACKAGE_DIR, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
  );
  /** @type {unknown} */
  const packed = JSON.parse(output);
  return join(work, textField([packed].flat()[0], "filename"));
}

const packageDir = extractPackage();

/** @returns {string} the extracted tarball's package directory */
function extractPackage() {
  execFileSync("tar", ["-xzf", pack(), "-C", work]);
  return join(work, "package");
}

/**
 * @param {string[]} args
 * @param {string} cwd
 * @returns {import("node:child_process").SpawnSyncReturns<string>}
 */
function runBin(args, cwd) {
  return spawnSync(
    process.execPath,
    [join(packageDir, "bin", "agent-skills.mjs"), ...args],
    { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  );
}

/** @returns {string} an AntelopeJS project with an installed package shipping one skill */
function makeSkillProject() {
  const project = makeTempDir();
  writeAntelopeConfig(project);
  writeSkillPackage(
    join(project, "node_modules", "@antelopejs", "shipper"),
    "@antelopejs/shipper",
    ["shipped-skill"],
  );
  return project;
}

void test("the published package's workflowSkillsDir holds the plugin's DMS workflow skills and no other plugin skill", async () => {
  /** @type {unknown} */
  const published = await import(
    pathToFileURL(join(packageDir, "index.mjs")).href
  );
  const dir = textField(published, "workflowSkillsDir");

  for (const name of WORKFLOW_SKILLS)
    assert.ok(existsSync(join(dir, name, "SKILL.md")), name);
  for (const name of OTHER_PLUGIN_SKILLS)
    assert.equal(existsSync(join(dir, name)), false, name);
});

void test("packing leaves no copied skills or sync scripts in the source checkout", () => {
  assert.equal(existsSync(join(PACKAGE_DIR, "skills")), false);
  assert.equal(existsSync(join(PACKAGE_DIR, "sync")), false);
});

void test("agent-skills sync links the skill into both targets and prints nothing (a bin that logs or syncs one target fails)", () => {
  const project = makeSkillProject();

  const result = runBin(["sync"], project);

  assert.equal(result.status, 0);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr, "");
  for (const target of [".claude", ".agents"])
    assert.ok(
      existsSync(
        join(project, target, "skills", "shipper--shipped-skill", "SKILL.md"),
      ),
      target,
    );
  removeDir(project);
});

void test("agent-skills sync outside an AntelopeJS project warns, exits 0 and writes no skills directory (a bin that scaffolds .claude or exits non-zero fails)", () => {
  const dir = makeTempDir();

  const result = runBin(["sync"], dir);

  assert.equal(result.status, 0);
  assert.match(result.stderr, /^warning: /);
  assert.equal(existsSync(join(dir, ".claude")), false);
  assert.equal(existsSync(join(dir, ".agents")), false);
  removeDir(dir);
});

void test("agent-skills sync warns and still exits 0 when the sync throws (a bin that propagates the child's failure fails an install)", () => {
  const project = makeSkillProject();
  writeFile(join(project, ".claude"), "not a directory");

  const result = runBin(["sync"], project);

  assert.equal(result.status, 0);
  assert.match(result.stderr, /warning: /);
  assert.match(result.stderr, /npx agent-skills sync/);
  removeDir(project);
});

void test("agent-skills rejects an unknown command, no command and extra arguments with exit 2 (a bin that syncs anyway fails)", () => {
  const project = makeSkillProject();

  for (const args of [["bogus"], [], ["sync", "--dry-run"]])
    assert.equal(runBin(args, project).status, 2, args.join(" "));
  assert.equal(existsSync(join(project, ".claude")), false);
  removeDir(project);
});
