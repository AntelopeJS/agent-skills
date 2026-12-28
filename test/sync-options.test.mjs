import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

import {
  makeTempDir,
  removeDir,
  writeAntelopeConfig,
  writeSkillPackage,
} from "./helpers.mjs";

const SCRIPT = join(
  import.meta.dirname,
  "..",
  "plugin",
  "scripts",
  "sync-skills.mjs",
);

void test("--help and an argument the sync does not know change nothing (a sync that ignores them fails)", () => {
  const root = makeTempDir();
  /** @param {string[]} args */
  const sync = (args) =>
    spawnSync(process.execPath, [SCRIPT, ...args], {
      cwd: root,
      encoding: "utf8",
    });
  const entry = join(root, ".claude", "skills", "tool-use");
  try {
    writeAntelopeConfig(root);
    writeSkillPackage(join(root, "node_modules", "tool"), "tool", ["use"]);
    for (const flag of ["--help", "-h"]) {
      const { status, stdout } = sync([flag]);
      assert.equal(status, 0);
      assert.match(stdout, /--dry-run/);
      assert.equal(existsSync(entry), false);
    }
    for (const mistyped of ["--dryrun", "codex"]) {
      const { status, stderr } = sync([mistyped]);
      assert.equal(status, 2);
      assert.match(stderr, new RegExp(mistyped));
      assert.equal(existsSync(entry), false);
    }

    assert.equal(sync(["--"]).status, 0);
    assert.equal(existsSync(entry), true);
  } finally {
    removeDir(root);
  }
});
