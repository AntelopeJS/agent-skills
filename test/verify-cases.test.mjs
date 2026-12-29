import { test } from "node:test";
import assert from "node:assert/strict";

import {
  loadCases,
  minimumGaps,
  unsupportedMentions,
} from "../scripts/lib/cases.mjs";
import { corpusOptions } from "../scripts/lib/eval-options.mjs";
import { caseOf, skillOf } from "./helpers.mjs";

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

void test("a mustMention naming a command the skill dropped is reported, while taught names and absent skills pass", () => {
  const skill = skillOf("verify-dms", {
    content: "Run vitest before pushing.",
  });
  const stale = caseOf("verify-dms", ["verify-dms"], {
    expect: { mustMention: ["dms-control", "vitest"] },
  });
  const taught = caseOf("verify-dms-ok", ["verify-dms"], {
    expect: { mustMention: ["vitest"] },
  });
  const absent = caseOf("other", ["verify-other"], {
    expect: { mustMention: ["anything"] },
  });

  assert.deepEqual(unsupportedMentions([stale, taught, absent], [skill]), [
    { id: "verify-dms", name: "dms-control" },
  ]);
});
