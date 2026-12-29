import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, lstatSync, realpathSync, rmSync } from "node:fs";
import { join } from "node:path";

import {
  link,
  makeTempDir,
  removeDir,
  runScript,
  writeAntelopeConfig,
  writeFile,
  writeJson,
  writeSkillPackage,
} from "./helpers.mjs";
import { listDir, readText } from "./helpers/read.mjs";

/** @type {string} */
let work;
/** @type {string} */
let project;
/** @type {string} */
let cached;
/** @type {string} */
let entries;

beforeEach(() => {
  work = realpathSync(makeTempDir());
  project = join(work, "project");
  cached = join(project, ".antelope", "cache", "mod@1.0.0");
  entries = join(project, ".claude", "skills");
  writeAntelopeConfig(project);
  writeSkillPackage(cached, "mod", ["mod-a"]);
});

afterEach(() => {
  removeDir(work);
});

/**
 * @param {string[]} [args]
 * @returns {string} what the sync printed on stdout
 */
function sync(args = []) {
  return runScript("sync-skills.mjs", project, args);
}

/**
 * Leaves `.antelope` as the host of a Docker volume sees it: an empty folder.
 */
function emptyCache() {
  rmSync(join(project, ".antelope", "cache"), { recursive: true });
}

/**
 * @returns {string[]} the copies the claude target holds
 */
function copies() {
  return listDir(join(entries, ".ajs-copies"));
}

void test("the skills of cached modules read without the cache, at the version that runs (a link into the cache, or to the installed copy, fails)", () => {
  writeSkillPackage(join(project, "node_modules", "mod"), "mod", ["mod-a"]);
  writeFile(join(cached, "skills/mod-a/references/api.md"), "cached\n");
  writeJson(join(cached, "package.json"), {
    name: "mod",
    antelopeJs: { skills: ["skills"] },
    dependencies: { dep: "1" },
  });
  writeSkillPackage(join(cached, "node_modules", "dep"), "dep", ["dep-a"]);
  sync();

  emptyCache();

  for (const target of [".claude", ".agents"]) {
    const skills = join(project, target, "skills");
    assert.match(readText(join(skills, "mod-a/SKILL.md")), /name: mod-a/);
    assert.match(readText(join(skills, "dep-a/SKILL.md")), /name: dep-a/);
    assert.equal(readText(join(skills, "mod-a/references/api.md")), "cached\n");
  }
});

void test("a sync follows a cached skill that changes under the same version and drops the old copy (a copy named after the version fails)", () => {
  sync();
  writeFile(join(cached, "skills/mod-a/SKILL.md"), "second\n");

  assert.match(sync(), /^\.claude\/skills: 1 added, 0 removed/m);

  assert.equal(readText(join(entries, "mod-a/SKILL.md")), "second\n");
  assert.equal(copies().length, 1);
});

void test("a sync repairs an edited copy and keeps its entry (a sync that only checks that the copy exists fails)", () => {
  const skill = join(entries, "mod-a/SKILL.md");
  sync();
  const original = readText(skill);
  writeFile(skill, "edited\n");
  writeFile(join(entries, "mod-a/extra.md"), "extra\n");

  assert.match(sync(), /^\.claude\/skills: .* 1 up to date/m);

  assert.equal(readText(skill), original);
  assert.equal(existsSync(join(entries, "mod-a/extra.md")), false);
});

void test("--list copies nothing", () => {
  sync(["--list"]);

  assert.equal(existsSync(join(project, ".claude")), false);
  sync();
  writeFile(join(cached, "skills/mod-a/SKILL.md"), "second\n");
  const before = copies();

  sync(["--list"]);

  assert.deepEqual(copies(), before);
});

void test("git ignores the copies", () => {
  sync();

  assert.ok(
    readText(join(entries, ".gitignore")).split("\n").includes(".ajs-copies"),
  );
});

void test("copies no file a cached skill links to outside the cache, and ends on a link to its own parent (a copy that follows every link fails)", () => {
  const skill = join(cached, "skills", "mod-a");
  writeFile(join(work, "secret"), "secret\n");
  writeFile(join(cached, "shared.md"), "shared\n");
  link(join(work, "secret"), join(skill, "secret.md"));
  link(join(cached, "shared.md"), join(skill, "shared.md"));
  link(join(cached, "skills"), join(skill, "loop"));

  sync();
  emptyCache();

  assert.deepEqual(listDir(join(entries, "mod-a")).sort(), [
    "SKILL.md",
    "shared.md",
  ]);
  assert.ok(lstatSync(join(entries, "mod-a/shared.md")).isFile());
});

void test("a linked .ajs-copies stops the target and keeps what it leads to (a prune through the link fails)", () => {
  const shared = join(project, "shared");
  const kept = join(shared, "0123456789abcdef", "kept");
  writeFile(kept, "kept\n");
  link(shared, join(entries, ".ajs-copies"));

  const printed = sync(["--target", "claude", "--json"]);

  assert.match(printed, /\.ajs-copies is not a regular folder/);
  assert.deepEqual(listDir(shared), ["0123456789abcdef"]);
  assert.equal(readText(kept), "kept\n");
});
