import { readFileSync } from "node:fs";

import { skillOf } from "../helpers.mjs";

/**
 * The verify-dms skill of AntelopeJS/dms as it reads today, the one the
 * verify-dms eval case has to agree with.
 * @returns {ReturnType<typeof skillOf>}
 */
export function verifyDmsFixtureSkill() {
  return skillOf("verify-dms", {
    content: readFileSync(
      new URL("../fixtures/verify-dms/SKILL.md", import.meta.url),
      "utf8",
    ),
  });
}
