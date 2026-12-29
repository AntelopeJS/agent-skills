import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { join } from "node:path";

import {
  link,
  makeTempDir,
  removeDir,
  writeAntelopeConfig,
  writeFile,
  writeJson,
  writeSkillPackage,
} from "./helpers.mjs";
import { listDir, readText } from "./helpers/read.mjs";
import { readJsonFile } from "../plugin/scripts/lib/json.mjs";
import {
  enterProjectDirectory,
  replaceFile,
} from "../plugin/scripts/lib/project-directory.mjs";

const SCRIPT = join(
  import.meta.dirname,
  "..",
  "plugin",
  "scripts",
  "sync-skills.mjs",
);
const MARKER = "marker\n";
const TARGETS = [
  { name: "claude", parent: ".claude" },
  { name: "codex", parent: ".agents" },
];
const START_DIR = process.cwd();
/** @type {string} */
let work;
/** @type {string} */
let project;
/** @type {string} */
let outside;

beforeEach(() => {
  work = realpathSync(makeTempDir());
  project = join(work, "project");
  outside = join(work, "outside");
  writeAntelopeConfig(project);
  writeSkillPackage(join(project, "node_modules", "mod-a"), "mod-a", ["alpha"]);
  writeFile(join(outside, "marker"), MARKER);
});

afterEach(() => {
  process.chdir(START_DIR);
  removeDir(work);
});

/**
 * @param {string} target
 * @returns {string[]} what the hook-mode sync printed on stderr, after checking it exited 0
 */
function quietSync(target) {
  const run = spawnSync(
    process.execPath,
    [SCRIPT, "--quiet", "--target", target],
    { cwd: project, encoding: "utf8" },
  );
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout, "");
  return run.stderr.split("\n").filter((line) => line !== "");
}

function assertOutsideUntouched() {
  assert.deepEqual(listDir(outside), ["marker"]);
  assert.equal(readText(join(outside, "marker")), MARKER);
}

for (const { name, parent } of TARGETS) {
  for (const file of [".gitignore", ".ajs-managed.json"]) {
    void test(`${name}: a linked ${file} stops the target with one line and keeps the linked file (a sync that writes through the link fails)`, () => {
      link(join(outside, "marker"), join(project, parent, "skills", file));

      const lines = quietSync(name);

      assert.equal(lines.length, 1);
      assert.match(lines[0], /^warning: .*is not a regular file/);
      assertOutsideUntouched();
      assert.deepEqual(listDir(join(project, parent, "skills")), [file]);
    });

    void test(`${name}: a ${file} linked to a missing file creates nothing (a check that follows the link reads it as absent and fails)`, () => {
      link(join(outside, "new"), join(project, parent, "skills", file));

      assert.equal(quietSync(name).length, 1);
      assertOutsideUntouched();
    });
  }

  void test(`${name}: a ${parent} or ${parent}/skills linked out of the project is left alone with one line (a check of the last part only, or after creating it, fails)`, () => {
    for (const path of [
      join(project, parent),
      join(project, parent, "skills"),
    ]) {
      link(outside, path);

      const lines = quietSync(name);

      assert.equal(lines.length, 1);
      assert.match(lines[0], /^warning: .*inside the project/);
      assertOutsideUntouched();
      removeDir(join(project, parent));
    }
  });

  void test(`${name}: a manifest entry with a path removes nothing outside the skills directory and leaves the manifest (a prune that joins the raw name fails)`, () => {
    symlinkSync("marker", join(outside, "kept"));
    const manifest = join(project, parent, "skills", ".ajs-managed.json");
    writeJson(manifest, { entries: ["../../../outside/kept", "..", "a\nb"] });

    const lines = quietSync(name);

    assert.equal(lines.length, 1);
    assert.match(lines[0], /ignored 3 entries/);
    assert.ok(lstatSync(join(outside, "kept")).isSymbolicLink());
    assert.deepEqual(readJsonFile(manifest), { entries: ["mod-a-alpha"] });
  });
}

void test("a target that is refused does not stop the other one (a refusal that exits fails)", () => {
  link(outside, join(project, ".claude"));

  assert.equal(quietSync("all").length, 1);

  assert.ok(existsSync(join(project, ".agents/skills/mod-a-alpha/SKILL.md")));
  assertOutsideUntouched();
});

void test("a sibling folder whose name starts with the project's is outside it (a string prefix check fails)", () => {
  const sibling = join(work, "project-two");
  mkdirSync(sibling);
  link(sibling, join(project, ".agents", "skills"));

  assert.equal(quietSync("codex").length, 1);
  assert.deepEqual(listDir(sibling), []);
});

void test("a skills directory linked into .git or to the project itself is left alone (a check of the project boundary only fails)", () => {
  mkdirSync(join(project, ".git"));
  for (const folder of [join(project, ".git"), project]) {
    link(folder, join(project, ".agents", "skills"));

    assert.equal(quietSync("codex").length, 1);
    removeDir(join(project, ".agents"));
  }
  assert.deepEqual(listDir(join(project, ".git")), []);
  assert.equal(existsSync(join(project, ".gitignore")), false);
});

void test("a skills directory linked to another folder of the project syncs, and its entries resolve from there (links computed from the unresolved path fail)", () => {
  const shared = join(project, "tools", "agents", "shared", "skills");
  mkdirSync(shared, { recursive: true });
  link(shared, join(project, ".agents", "skills"));

  assert.deepEqual(quietSync("codex"), []);
  assert.deepEqual(quietSync("codex"), []);

  assert.ok(existsSync(join(shared, "mod-a-alpha", "SKILL.md")));
  assert.deepEqual(readJsonFile(join(shared, ".ajs-managed.json")), {
    entries: ["mod-a-alpha"],
  });
});

void test("two targets sharing one directory through a link both sync (a sync that refuses every link fails)", () => {
  mkdirSync(join(project, ".agents", "skills"), { recursive: true });
  link(join(project, ".agents", "skills"), join(project, ".claude", "skills"));

  assert.deepEqual(quietSync("all"), []);

  assert.ok(existsSync(join(project, ".claude/skills/mod-a-alpha/SKILL.md")));
});

void test("skips an entry whose name is not plain and links the others (a check of the separator only fails)", () => {
  writeSkillPackage(join(project, "node_modules", "mod-b"), "mod-b", [
    "one\n!two",
  ]);
  writeSkillPackage(join(project, "node_modules", "dots"), "..", ["x"]);

  const lines = quietSync("codex");

  assert.deepEqual(lines.sort(), [
    'warning: "..-x": not a plain entry name — skipped.',
    'warning: "mod-b-one\\n!two": not a plain entry name — skipped.',
  ]);
  assert.deepEqual(
    readText(join(project, ".agents/skills/.gitignore")).split("\n").slice(1),
    [".gitignore", ".ajs-managed.json", "mod-a-alpha", ""],
  );
});

void test("a write goes to the directory that was checked when a link takes its path afterwards (a write by full path fails)", () => {
  const { dir } = enterProjectDirectory(project, [".agents", "skills"], true);
  renameSync(join(project, ".agents"), join(project, "moved"));
  mkdirSync(join(outside, "skills"));
  link(outside, join(project, ".agents"));

  replaceFile("list", "content\n");

  assert.equal(dir, join(project, ".agents", "skills"));
  assert.equal(readText(join(project, "moved", "skills", "list")), "content\n");
  assert.deepEqual(listDir(join(outside, "skills")), []);
});

void test("replaceFile replaces a link that appeared after the check (a write through it fails)", () => {
  process.chdir(project);
  link(join(outside, "marker"), join(project, "list"));

  replaceFile("list", "content\n");

  assert.ok(lstatSync(join(project, "list")).isFile());
  assert.equal(readText(join(project, "list")), "content\n");
  assertOutsideUntouched();
});

void test("a .claude that is a file is left alone with one line and the other target syncs (a sync that enters it throws and fails)", () => {
  writeFile(join(project, ".claude"), MARKER);

  const result = spawnSync(process.execPath, [SCRIPT, "--quiet"], {
    cwd: project,
    encoding: "utf8",
  });

  assert.equal(result.status, 0);
  assert.match(
    result.stderr,
    /^warning: \.claude\/skills: not synced[^\n]*\n$/,
  );
  assert.equal(readText(join(project, ".claude")), MARKER);
  assert.ok(existsSync(join(project, ".agents", "skills", "mod-a-alpha")));
});

/**
 * @param {string[]} [nodeArgs]
 * @returns {import("node:child_process").SpawnSyncReturns<string>}
 */
function syncQuietly(nodeArgs = []) {
  return spawnSync(process.execPath, [...nodeArgs, SCRIPT, "--quiet"], {
    cwd: project,
    encoding: "utf8",
  });
}

void test("a sync that stopped before it wrote its manifest is finished by the next one (its links then read as the user's, and fail)", () => {
  const manifest = join(project, ".claude", "skills", ".ajs-managed.json");
  syncQuietly();
  rmSync(manifest);

  syncQuietly();

  assert.deepEqual(readJsonFile(manifest), { entries: ["mod-a-alpha"] });
});

/** Makes every link a sync is about to make, as another sync would between its check and its write. */
const RIVAL = `data:text/javascript,${encodeURIComponent(
  'import fs from "node:fs"; import { syncBuiltinESMExports } from "node:module"; const make = fs.symlinkSync; fs.symlinkSync = (...args) => { make(...args); make(...args); }; syncBuiltinESMExports();',
)}`;

void test("a sync whose link another one makes first succeeds and manages it (a link made without expecting it fails)", () => {
  const result = syncQuietly(["--import", RIVAL]);

  assert.equal(result.stderr, "");
  assert.equal(result.status, 0);
  assert.deepEqual(
    readJsonFile(join(project, ".claude", "skills", ".ajs-managed.json")),
    { entries: ["mod-a-alpha"] },
  );
});

void test("links no skill that leads out of its package, and prunes one linked before (a check of the skills folder, or of one of the folder and the SKILL.md, fails)", () => {
  const pkg = join(project, "node_modules", "kit");
  const names = ["kit-back", "kit-dir", "kit-file", "kit-near"];
  writeSkillPackage(pkg, "kit", names);
  const entries = join(project, ".claude", "skills");
  quietSync("claude");
  for (const name of names) assert.ok(existsSync(join(entries, name)), name);
  const skills = join(pkg, "skills");
  const far = join(outside, "far");
  writeFile(join(far, "SKILL.md"), "---\nname: far\n---\n");
  link(join(skills, "kit-near", "SKILL.md"), join(outside, "SKILL.md"));
  for (const path of ["kit-back", "kit-dir", join("kit-file", "SKILL.md")])
    removeDir(join(skills, path));
  link(outside, join(skills, "kit-back"));
  link(far, join(skills, "kit-dir"));
  link(join(far, "SKILL.md"), join(skills, "kit-file", "SKILL.md"));

  const printed = quietSync("claude");

  assert.deepEqual(
    names.filter((name) => existsSync(join(entries, name))),
    ["kit-near"],
  );
  assert.deepEqual(
    printed,
    ["kit-back", "kit-dir", "kit-file"].map(
      (name) =>
        `warning: kit: skill '${name}' leads outside the package — skipped.`,
    ),
  );
});
