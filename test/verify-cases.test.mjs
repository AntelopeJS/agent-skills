import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";

import {
  loadCases,
  minimumGaps,
  unsupportedMentions,
} from "../scripts/lib/cases.mjs";
import { corpusOptions } from "../scripts/lib/eval-options.mjs";
import { caseOf, skillOf } from "./helpers.mjs";
import { readText } from "./helpers/read.mjs";

const VERIFY_SKILLS = corpusOptions({ published: true }).repoSkills.map(
  (entry) => entry.skill,
);

void test("every verification skill a case names is a listed repository skill", () => {
  const { cases } = loadCases({ skills: [] });
  const named = cases
    .filter((item) => item.area === "verify")
    .flatMap((item) => [
      ...item.expect.skills,
      ...(item.expect.acceptable ?? []),
      ...(item.expect.avoid ?? []),
    ])
    .filter((name) => name.startsWith("verify-"));

  assert.deepEqual(
    named.filter((name) => !VERIFY_SKILLS.includes(name)),
    [],
  );
});

void test("each verification skill meets the case minimum of the corpus check", () => {
  const { cases } = loadCases({ skills: [] });

  assert.deepEqual(
    minimumGaps(
      cases,
      VERIFY_SKILLS.map((name) => skillOf(name)),
    ),
    [],
  );
});

const FIXTURE_DMS_SKILL = skillOf("verify-dms", {
  content: readText(
    join(import.meta.dirname, "fixtures", "verify-dms", "SKILL.md"),
  ),
});

void test("the verify-dms case expects only what the verify-dms skill says", () => {
  const { cases } = loadCases({ skills: [] });

  assert.deepEqual(unsupportedMentions(cases, [FIXTURE_DMS_SKILL]), []);
});

void test("a mustMention naming a command the skill dropped is reported", () => {
  const stale = caseOf("verify-dms", ["verify-dms"], {
    expect: { mustMention: ["dms-control", "vitest"] },
  });

  assert.deepEqual(unsupportedMentions([stale], [FIXTURE_DMS_SKILL]), [
    { id: "verify-dms", name: "dms-control" },
  ]);
});
