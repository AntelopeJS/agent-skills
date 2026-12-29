import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";

import { compileDesign, dmsDefaultDesign } from "@antelopejs/dms-design";

import { listedVariables } from "../scripts/lib/sketch-variables.mjs";

const SCRIPT = join(
  import.meta.dirname,
  "..",
  "scripts",
  "sketch-variables.mjs",
);

void test("listedVariables matches every public variable of the DMS default design", () => {
  const dms = dmsDefaultDesign();
  const expected = compileDesign(dms.sources, dms)
    .publicVariables.map((variable) => variable.name)
    .sort();

  assert.deepEqual([...listedVariables()].sort(), expected);
});

void test("listedVariables rejects a file without its marker block", () => {
  assert.throws(
    () => listedVariables("no markers here"),
    /the file has no <!-- sketch-variables:start -->/,
  );
});

void test("sketch-variables --check passes on the committed list", () => {
  const result = spawnSync(process.execPath, [SCRIPT, "--check"], {
    encoding: "utf8",
  });

  assert.equal(result.status, 0, result.stderr);
});
