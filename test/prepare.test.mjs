import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { makeTempDir, removeDir } from "./helpers.mjs";

const PREPARE = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "scripts",
  "prepare.mjs",
);

/**
 * @param {string} cwd
 * @returns {import("node:child_process").SpawnSyncReturns<string>}
 */
function prepareIn(cwd) {
  return spawnSync(process.execPath, [PREPARE], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, PATH: dirname(process.execPath) },
  });
}

void test("prepare exits 0 and prints nothing outside a git checkout", () => {
  const dir = makeTempDir();
  try {
    const result = prepareIn(dir);
    assert.equal(result.status, 0);
    assert.equal(result.stdout + result.stderr, "");
  } finally {
    removeDir(dir);
  }
});

void test("prepare skips a checkout with no git or lefthook on PATH and exits 0", () => {
  const dir = makeTempDir();
  try {
    mkdirSync(join(dir, ".git"));
    const result = prepareIn(dir);
    assert.equal(result.status, 0);
    assert.equal(result.stdout + result.stderr, "");
  } finally {
    removeDir(dir);
  }
});
