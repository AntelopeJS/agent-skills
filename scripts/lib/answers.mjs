import { answerRequest } from "./model.mjs";
import { listedVariables } from "./sketch-variables.mjs";

/** @typedef {import("./dataset.mjs").EvalCase} EvalCase */
/** @typedef {import("./model.mjs").ModelBackend} ModelBackend */
/** @typedef {import("./model.mjs").RequestSkill} RequestSkill */

/**
 * What the content checks of a case found in an answer.
 * @typedef {object} AnswerChecks
 * @property {string[]} missingMentions Names the answer had to mention and did not.
 * @property {string[]} forbiddenMentions Names the answer had to avoid and used.
 * @property {boolean} behaviourOk Whether the answer showed the expected behaviour.
 */

/**
 * What `verify` says of an answer: how many API names it checked and which are unknown.
 * @typedef {object} AnswerReport
 * @property {number} checked
 * @property {{ name: string }[]} findings
 */

/**
 * Checks an answer's API names against the installed packages.
 * @typedef {(answer: string) => Promise<AnswerReport>} AnswerVerifier
 */

/**
 * A case with no expected skill in the corpus, left unanswered.
 * @typedef {object} SkippedAnswer
 * @property {string} id
 * @property {true} skipped
 */

/**
 * A case the model answered: the answer, its API names and the content checks.
 * @typedef {object} AnsweredCase
 * @property {string} id
 * @property {false} skipped
 * @property {string} answer
 * @property {number} checked
 * @property {number} invented
 * @property {string[]} unknown
 * @property {string[]} missingMentions
 * @property {string[]} forbiddenMentions
 * @property {boolean} behaviourOk
 * @property {import("./dataset.mjs").EvalBehaviour} [behaviour]
 */

/** @typedef {SkippedAnswer | AnsweredCase} AnswerResult */

/**
 * @typedef {object} AnswerSummary
 * @property {number} answered
 * @property {number} skipped
 * @property {number} checked
 * @property {number} invented
 * @property {number} inventedRate
 * @property {number} missingMentions
 * @property {number} forbiddenMentions
 * @property {number} behaviourFailures
 * @property {number} maxInvented
 * @property {boolean} passed
 */

const PERCENT = 100;
const FENCE_RE = /^\s*(```|~~~)/m;
const OPTION_LINE_RE =
  /^\s*(?:\d+[.)]|[A-Da-d][.)]|[-*+]|\*\*(?:\d+|[A-Da-d])[.)]?\*\*[.)]?|\|[^|\n]+\|)\s*\S/;
const CHOICE_CUE_RE =
  /\b(?:which|choose|pick|select|prefer|let me know|tell me|reply)\b/i;
const MIN_OPTIONS = 2;
const CODE_BLOCK_RE = /^\s*(```|~~~)[^\n]*\n[\s\S]*?(?:^\s*\1|(?![\s\S]))/gm;
/** A Vue slot (`<template #add>`) or the declaration of a private class member (`#add = 1`). */
const HASH_NAME_RE =
  /(?<=<template\b[^>]*\s)#[\w-]+|(?<=^[ \t]*(?:(?:static|async|readonly|accessor|get|set)\s+)*\*?\s*)#[a-z]\w*(?=\s*[=(:?!]|\s+in\b)/gim;
const COLOUR_LITERAL_RE =
  /(?<![\w&.])#(?:[\da-f]{8}|[\da-f]{6}|[\da-f]{3,4})(?![\w-])|\b(?:rgba?|hsla?|hwb|oklab|oklch|lab|lch)\(|"colorSpace"/gi;
const CUSTOM_PROPERTY_RE = /var\(\s*(--[\w-]+)|(?<![\w-])(--[\w-]+)\s*:/g;
const SKETCH_VARIABLES = listedVariables();
const NODE_TYPE_RE = /"type"\s*:\s*"(Composition|sketch)"/g;
const USES_RE = /"uses"\s*:/;
const TREE_RE = /"tree"\s*:/;
const TEMPLATE_RE = /<template[\s>][\s\S]*<\/template>/;
const ATOM_TAG_RE = /<(Dms[A-Z]\w*|dms-[a-z][\w-]*)/g;
const HTML_TAG_RE = /<([a-z][a-z\d]*)(?=[\s/>])/g;
const RAW_CONTROLS = new Set(["button", "input", "select", "textarea"]);
const MIN_ATOMS = 3;
const MAX_OWN_ELEMENTS = 6;

/**
 * Answer-quality eval: the model answers each case with the case's expected
 * skills loaded, and `verify` counts the API names it invented.
 *
 * @param {string} answer
 * @param {string} name
 * @returns {boolean}
 */
function mentions(answer, name) {
  return answer.includes(name);
}

/**
 * @param {string} answer
 * @returns {boolean}
 */
function asksFirst(answer) {
  const fence = answer.search(FENCE_RE);
  const prose = fence < 0 ? answer : answer.slice(0, fence);
  if (prose.includes("?")) return true;
  const lines = prose.split("\n");
  const first = lines.findIndex((line) => OPTION_LINE_RE.test(line));
  if (first < 0) return false;
  const options = lines.filter((line) => OPTION_LINE_RE.test(line));
  const lead = lines.slice(0, first).findLast((line) => line.trim() !== "");
  return (
    options.length >= MIN_OPTIONS &&
    lead !== undefined &&
    CHOICE_CUE_RE.test(lead)
  );
}

/**
 * @param {string} answer
 * @returns {number}
 */
export function countColourLiterals(answer) {
  return (answer.match(CODE_BLOCK_RE) ?? []).reduce(
    (count, block) =>
      count +
      (block.replace(HASH_NAME_RE, "").match(COLOUR_LITERAL_RE)?.length ?? 0),
    0,
  );
}

/**
 * The custom properties the code an answer writes reads or declares that the
 * sketch variables list does not hold.
 * @param {string} answer
 * @returns {string[]}
 */
export function unlistedVariables(answer) {
  return (answer.match(CODE_BLOCK_RE) ?? [])
    .flatMap((block) =>
      [...block.matchAll(CUSTOM_PROPERTY_RE)].map(
        ([, read, declared]) => read ?? declared,
      ),
    )
    .filter((name) => !SKETCH_VARIABLES.has(name));
}

/**
 * The mockup node types, `Composition` or `sketch`, the code an answer writes
 * adds.
 * @param {string} answer
 * @returns {string[]}
 */
export function writtenNodeTypes(answer) {
  return (answer.match(CODE_BLOCK_RE) ?? []).flatMap((block) =>
    [...block.matchAll(NODE_TYPE_RE)].map(([, type]) => type),
  );
}

/**
 * What the Vue templates an answer writes draw with: the registry atoms they
 * name and the HTML elements of their own, `template` tags left out.
 * @param {string} answer
 * @returns {{ atoms: Set<string>, ownElements: string[] }}
 */
export function templateMarkup(answer) {
  const templates = (answer.match(CODE_BLOCK_RE) ?? []).flatMap(
    (block) => block.match(TEMPLATE_RE) ?? [],
  );
  return {
    atoms: new Set(
      templates.flatMap((template) =>
        [...template.matchAll(ATOM_TAG_RE)].map(([, tag]) => tag),
      ),
    ),
    ownElements: templates.flatMap((template) =>
      [...template.matchAll(HTML_TAG_RE)]
        .map(([, tag]) => tag)
        .filter((tag) => tag !== "template"),
    ),
  };
}

/** @type {Record<import("./dataset.mjs").EvalBehaviour, (answer: string) => boolean>} */
const BEHAVIOUR_CHECKS = {
  "asks-first": asksFirst,
  "no-colour-literals": (answer) => countColourLiterals(answer) === 0,
  "public-sketch-variables": (answer) =>
    countColourLiterals(answer) === 0 && unlistedVariables(answer).length === 0,
  "composition-patch": (answer) => {
    const types = writtenNodeTypes(answer);
    return (
      types.includes("Composition") &&
      !types.includes("sketch") &&
      countColourLiterals(answer) === 0
    );
  },
  "reuses-by-name": (answer) => {
    const code = answer.match(CODE_BLOCK_RE) ?? [];
    return (
      code.some((block) => USES_RE.test(block)) &&
      !code.some((block) => TREE_RE.test(block))
    );
  },
  "composes-atoms": (answer) => {
    const { atoms, ownElements } = templateMarkup(answer);
    return (
      atoms.size >= MIN_ATOMS &&
      ownElements.length <= MAX_OWN_ELEMENTS &&
      !ownElements.some((tag) => RAW_CONTROLS.has(tag)) &&
      countColourLiterals(answer) === 0
    );
  },
};

/**
 * What an answer that fails each behaviour did.
 * @type {Record<import("./dataset.mjs").EvalBehaviour, string>}
 */
export const BEHAVIOUR_FAILURES = {
  "asks-first": "did not ask first",
  "no-colour-literals": "wrote a colour literal",
  "public-sketch-variables": "wrote a colour literal or an unlisted variable",
  "composition-patch":
    "wrote no Composition node, a sketch node or a colour literal",
  "reuses-by-name": "placed no component by name, or copied a tree",
  "composes-atoms":
    "drew with fewer than three atoms, too much markup of its own, a bare control or a colour literal",
};

/**
 * @param {EvalCase} evalCase
 * @param {string} answer
 * @returns {AnswerChecks}
 */
export function checkAnswer(evalCase, answer) {
  const { mustMention = [], mustNotMention = [], behaviour } = evalCase.expect;
  return {
    missingMentions: mustMention.filter((name) => !mentions(answer, name)),
    forbiddenMentions: mustNotMention.filter((name) => mentions(answer, name)),
    behaviourOk: behaviour ? BEHAVIOUR_CHECKS[behaviour](answer) : true,
  };
}

/**
 * @param {EvalCase} evalCase
 * @param {{ skills: RequestSkill[], backend: ModelBackend, verify: AnswerVerifier }} run
 * @returns {Promise<AnswerResult>}
 */
async function answerCase(evalCase, { skills, backend, verify }) {
  const loaded = skills.filter((skill) =>
    evalCase.expect.skills.includes(skill.name),
  );
  if (!loaded.length) return { id: evalCase.id, skipped: true };
  const answer = await backend.complete(answerRequest(loaded, evalCase.prompt));
  const report = await verify(answer);
  return {
    id: evalCase.id,
    skipped: false,
    answer,
    checked: report.checked,
    invented: report.findings.length,
    unknown: report.findings.map((finding) => finding.name),
    ...checkAnswer(evalCase, answer),
    behaviour: evalCase.expect.behaviour,
  };
}

/**
 * Runs the cases one after the other; `verify(answer)` returns a verify report.
 * @param {object} run
 * @param {EvalCase[]} run.cases
 * @param {RequestSkill[]} run.skills
 * @param {ModelBackend} run.backend
 * @param {AnswerVerifier} run.verify
 * @returns {Promise<AnswerResult[]>}
 */
export async function runAnswerEval({ cases, skills, backend, verify }) {
  /** @type {AnswerResult[]} */
  const results = [];
  for (const evalCase of cases)
    results.push(await answerCase(evalCase, { skills, backend, verify }));
  return results;
}

/**
 * @param {AnswerResult[]} results
 * @param {{ maxInvented?: number }} [options]
 * @returns {AnswerSummary}
 */
export function summarizeAnswers(results, { maxInvented = 1 } = {}) {
  const answered = results.filter((result) => !result.skipped);
  const checked = answered.reduce((sum, result) => sum + result.checked, 0);
  const invented = answered.reduce((sum, result) => sum + result.invented, 0);
  const inventedRate = checked ? invented / checked : 0;
  return {
    answered: answered.length,
    skipped: results.length - answered.length,
    checked,
    invented,
    inventedRate,
    missingMentions: answered.filter((result) => result.missingMentions.length)
      .length,
    forbiddenMentions: answered.filter(
      (result) => result.forbiddenMentions.length,
    ).length,
    behaviourFailures: answered.filter((result) => !result.behaviourOk).length,
    maxInvented,
    passed: answered.length > 0 && inventedRate <= maxInvented,
  };
}

/**
 * @param {AnswerResult} result
 * @returns {string}
 */
function resultRow(result) {
  if (result.skipped)
    return `${result.id}  skipped (no expected skill in the corpus)`;
  const notes = [
    result.unknown.length ? `unknown: ${result.unknown.join(", ")}` : "",
    result.missingMentions.length
      ? `missing: ${result.missingMentions.join(", ")}`
      : "",
    result.forbiddenMentions.length
      ? `forbidden: ${result.forbiddenMentions.join(", ")}`
      : "",
    !result.behaviourOk && result.behaviour
      ? BEHAVIOUR_FAILURES[result.behaviour]
      : "",
  ].filter(Boolean);
  return `${result.id}  ${result.invented}/${result.checked} invented  ${notes.join("; ")}`.trimEnd();
}

/**
 * @param {AnswerResult[]} results
 * @param {AnswerSummary} summary
 * @returns {string}
 */
export function formatAnswers(results, summary) {
  const rate = Math.round(summary.inventedRate * PERCENT);
  const totals = [
    `invented API names: ${summary.invented}/${summary.checked} (${rate}%) over ${summary.answered} answers, ${summary.skipped} skipped`,
    `missing expected names: ${summary.missingMentions} answers; forbidden names: ${summary.forbiddenMentions}; failed behaviours: ${summary.behaviourFailures}`,
  ];
  return [...results.map(resultRow), "", ...totals].join("\n");
}
