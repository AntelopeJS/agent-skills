import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";

import { loadDataset, validateDataset } from "../scripts/lib/dataset.mjs";
import { makeTempDir, writeFile, writeJson } from "./helpers.mjs";

const VALID_CASE = {
  id: "orders-table",
  area: "dms",
  style: "clean",
  prompt: "Add an orders page with a table.",
  expect: { skills: ["dms-pages"] },
};

/**
 * @param {unknown} cases
 * @returns {string[]}
 */
function errorsOf(cases) {
  return validateDataset({ version: 1, cases });
}

void test("rejects missing fields, unknown keys and bad enum values", () => {
  const errors = errorsOf([
    { ...VALID_CASE, style: "shouty", extra: true, prompt: "" },
  ]);

  assert.ok(
    errors.some((e) => e.includes("orders-table") && e.includes("style")),
  );
  assert.ok(errors.some((e) => e.includes("extra")));
  assert.ok(errors.some((e) => e.includes("prompt")));
});

void test("rejects duplicate ids and an empty expected skill list", () => {
  const errors = errorsOf([
    VALID_CASE,
    { ...VALID_CASE, expect: { skills: [] } },
  ]);

  assert.ok(errors.some((e) => e.includes("duplicate")));
  assert.ok(errors.some((e) => e.includes("expect.skills")));
});

void test("rejects a skill both expected and merely acceptable, and unknown behaviours", () => {
  const errors = errorsOf([
    {
      ...VALID_CASE,
      expect: {
        skills: ["dms-pages"],
        acceptable: ["dms-pages"],
        behaviour: "dances",
      },
    },
  ]);

  assert.ok(errors.some((e) => e.includes("acceptable")));
  assert.ok(errors.some((e) => e.includes("behaviour")));
});

void test("a case file that is no JSON or invalid is named with every problem in the error", () => {
  const dir = makeTempDir();
  const file = join(dir, "cases.json");

  for (const text of ["{ broken", "{}"]) {
    writeFile(file, text);
    assert.throws(() => loadDataset(file), new RegExp(RegExp.escape(file)));
  }
  writeJson(file, {
    version: 1,
    cases: [
      { ...VALID_CASE, id: "Bad Id" },
      { ...VALID_CASE, id: "ok", area: "nowhere" },
    ],
  });
  assert.throws(() => loadDataset(file), /2 problems/);
});
