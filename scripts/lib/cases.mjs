import { existsSync } from "node:fs";
import { basename, join } from "node:path";

import { loadDataset, CENTRAL_FILES } from "./dataset.mjs";

/** @typedef {import("./dataset.mjs").EvalCase} EvalCase */

/**
 * A case with the place it came from: `central`, or the name of the skill
 * whose `cases.json` holds it.
 * @typedef {EvalCase & { source: string }} SourcedCase
 */

/**
 * The cases of a run, and the central ones a skill's own case replaced.
 * @typedef {object} LoadedCases
 * @property {SourcedCase[]} cases
 * @property {SourcedCase[]} shadowed
 */

/**
 * A skill below the case minimum and what it lacks.
 * @typedef {object} CaseGap
 * @property {string} skill
 * @property {string[]} missing
 */

export const SKILL_CASES_FILE = "cases.json";
export const CENTRAL_SOURCE = "central";

/**
 * @param {EvalCase[]} cases
 * @param {string} source
 * @returns {SourcedCase[]}
 */
function withSource(cases, source) {
  return cases.map((item) => ({ ...item, source }));
}

/**
 * The cases of several files. Throws on an id two of them hold: a run keeps one
 * answer per id, so the second case would never run.
 * @param {{ owner: string, file: string }[]} files
 * @returns {{ owner: string, cases: EvalCase[] }[]}
 */
function distinctCases(files) {
  /** @type {Map<string, string>} */
  const owners = new Map();
  return files.map(({ owner, file }) => {
    const { cases } = loadDataset(file);
    for (const { id } of cases) {
      const first = owners.get(id);
      if (first !== undefined)
        throw new Error(
          `case ${id} is in the cases of ${first} and of ${owner}; give each its own id`,
        );
      owners.set(id, owner);
    }
    return { owner, cases };
  });
}

/**
 * Collects the cases of a run: the central dataset, then each corpus skill's
 * own `cases.json`. A skill's case replaces the central one with its id, so a
 * package can take over a central case without a second copy running. Two
 * skills, or two central files, that share an id make it throw.
 * @param {object} options
 * @param {{ name: string, dir: string }[]} options.skills
 * @param {string} [options.centralFile]
 * @returns {LoadedCases}
 */
export function loadCases({ skills, centralFile }) {
  const central = withSource(
    distinctCases(
      (centralFile ? [centralFile] : CENTRAL_FILES).map((file) => ({
        owner: basename(file),
        file,
      })),
    ).flatMap(({ cases }) => cases),
    CENTRAL_SOURCE,
  );
  const own = distinctCases(
    skills
      .map(({ name, dir }) => ({
        owner: name,
        file: join(dir, SKILL_CASES_FILE),
      }))
      .filter(({ file }) => existsSync(file)),
  ).flatMap(({ owner, cases }) => withSource(cases, owner));
  const ownIds = new Set(own.map((item) => item.id));
  const cases = [...own, ...central.filter((item) => !ownIds.has(item.id))];
  return { cases, shadowed: central.filter((item) => ownIds.has(item.id)) };
}

/**
 * An answers case checks the answer's content: names it must mention or avoid,
 * or a behaviour. Other cases are trigger cases only.
 * @param {EvalCase} evalCase
 * @returns {boolean}
 */
export function isAnswersCase(evalCase) {
  const { mustMention, mustNotMention, behaviour } = evalCase.expect;
  return Boolean(mustMention?.length || mustNotMention?.length || behaviour);
}

/**
 * @param {string} skill
 * @param {EvalCase[]} cases
 * @returns {string[]}
 */
function gapsOf(skill, cases) {
  const triggers = cases.filter((item) => item.expect.skills.includes(skill));
  /** @type {string[]} */
  const missing = [];
  if (!triggers.some((item) => item.style === "clean"))
    missing.push("a clean should-trigger case");
  if (!triggers.some((item) => item.style === "casual"))
    missing.push("a casual should-trigger case");
  if (!cases.some((item) => item.expect.avoid?.includes(skill)))
    missing.push("a should-not-trigger case aimed at its nearest neighbour");
  if (!triggers.some(isAnswersCase))
    missing.push("an answers case with mustMention or behaviour");
  return missing;
}

/**
 * The case minimum of decision 17: per skill, one clean and one casual
 * should-trigger case, one should-not-trigger case aimed at its nearest
 * neighbour and one answers case. Returns the skills below it.
 * @param {EvalCase[]} cases
 * @param {{ name: string }[]} skills
 * @returns {CaseGap[]}
 */
export function minimumGaps(cases, skills) {
  return skills
    .map((skill) => ({ skill: skill.name, missing: gapsOf(skill.name, cases) }))
    .filter((gap) => gap.missing.length);
}

/**
 * A `mustMention` name none of the case's skills contains.
 * @typedef {object} UnsupportedMention
 * @property {string} id
 * @property {string} name
 */

/**
 * The `mustMention` names that none of a case's expected skills contains: a
 * name nothing teaches, such as a removed command, fails every answer. A case
 * whose expected skills are not in the corpus is left alone.
 * @param {EvalCase[]} cases
 * @param {{ name: string, content: string }[]} skills
 * @returns {UnsupportedMention[]}
 */
export function unsupportedMentions(cases, skills) {
  return cases.flatMap((item) => {
    const taught = skills.filter((skill) =>
      item.expect.skills.includes(skill.name),
    );
    if (!taught.length) return [];
    return (item.expect.mustMention ?? [])
      .filter((name) => !taught.some((skill) => skill.content.includes(name)))
      .map((name) => ({ id: item.id, name }));
  });
}
