import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, existsSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

import {
  link,
  makeTempDir,
  writeAntelopeConfig,
  writeSkillPackage,
} from "./helpers.mjs";
import { listDir } from "./helpers/read.mjs";
import { fieldOf } from "../plugin/scripts/lib/safe-read.mjs";
import { isText } from "../plugin/scripts/lib/values.mjs";

const PLUGIN_DIR = join(import.meta.dirname, "..", "plugin");
const work = makeTempDir();
const checkout = join(work, "plugin");
const checkoutPackage = join(checkout, "packages", "agent-skills");

cpSync(PLUGIN_DIR, checkout, {
  recursive: true,
  filter: (path) => basename(path) !== "node_modules",
});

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
    {
      cwd: checkoutPackage,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    },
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

void test("the published package's pluginSkillsDir holds every skill of the plugin and nothing else", async () => {
  /** @type {unknown} */
  const published = await import(
    pathToFileURL(join(packageDir, "index.mjs")).href
  );
  const dir = textField(published, "pluginSkillsDir");

  const packed = listDir(dir).sort();
  assert.deepEqual(packed, listDir(join(PLUGIN_DIR, "skills")).sort());
  for (const name of packed)
    assert.ok(existsSync(join(dir, name, "SKILL.md")), name);
});

void test("packing leaves no copied skills or sync scripts in the source checkout", () => {
  assert.equal(existsSync(join(checkoutPackage, "skills")), false);
  assert.equal(existsSync(join(checkoutPackage, "sync")), false);
});

void test("packing fails when a packed script imports one that packedFrom leaves out (a pack that skips it publishes a sync that cannot start)", () => {
  const plugin = join(makeTempDir(), "plugin");
  cpSync(checkout, plugin, { recursive: true });
  writeFileSync(
    join(plugin, "scripts", "sync-skills.mjs"),
    'export * from "./resolve-interface.mjs";\n',
  );

  const { status, stderr } = spawnSync(
    process.execPath,
    [join(plugin, "packages", "agent-skills", "scripts", "pack.mjs")],
    { encoding: "utf8" },
  );

  assert.notEqual(status, 0);
  assert.match(stderr, /resolve-interface\.mjs, which packedFrom/);
});

void test("git ignores what a pack that stopped halfway leaves behind (an unignored copy gets committed)", () => {
  /** @param {string[]} args */
  const git = (...args) =>
    execFileSync("git", args, { cwd: checkout, encoding: "utf8" });
  const packScript = join(checkoutPackage, "scripts", "pack.mjs");
  git("init", "--quiet");
  git("add", "--all");

  execFileSync(process.execPath, [packScript]);
  const untracked = git("ls-files", "--others", "--exclude-standard");
  execFileSync(process.execPath, [packScript, "--clean"]);

  assert.equal(untracked, "");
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
        join(project, target, "skills", "shipper-shipped-skill", "SKILL.md"),
      ),
      target,
    );
});

void test("agent-skills sync outside an AntelopeJS project warns, exits 0 and writes no skills directory (a bin that scaffolds .claude or exits non-zero fails)", () => {
  const dir = makeTempDir();

  const result = runBin(["sync"], dir);

  assert.equal(result.status, 0);
  assert.match(result.stderr, /^warning: /);
  assert.equal(existsSync(join(dir, ".claude")), false);
  assert.equal(existsSync(join(dir, ".agents")), false);
});

void test("agent-skills sync leaves a skills directory linked out of the project alone, warns once and syncs the other target (a packed copy without the check fails)", () => {
  const project = makeSkillProject();
  const outside = makeTempDir();
  link(outside, join(project, ".claude"));

  const result = runBin(["sync"], project);

  assert.equal(result.status, 0);
  assert.match(result.stderr, /^warning: [^\n]*inside the project[^\n]*\n$/);
  assert.deepEqual(listDir(outside), []);
  assert.ok(
    existsSync(join(project, ".agents", "skills", "shipper-shipped-skill")),
  );
});

void test("agent-skills sync warns and still exits 0 when the sync fails (a bin that propagates the child's failure fails an install)", () => {
  const project = makeSkillProject();
  for (const name of ["foo", "foo-bar"])
    writeSkillPackage(join(project, "node_modules", name), name, ["foo-bar-x"]);

  const result = runBin(["sync"], project);

  assert.equal(result.status, 0);
  assert.match(result.stderr, /warning: .*fix the error above/);
});

void test("agent-skills rejects an unknown command, no command and extra arguments with exit 2 (a bin that syncs anyway fails)", () => {
  const project = makeSkillProject();

  for (const args of [["bogus"], [], ["sync", "--dry-run"]])
    assert.equal(runBin(args, project).status, 2, args.join(" "));
  assert.equal(existsSync(join(project, ".claude")), false);
});
