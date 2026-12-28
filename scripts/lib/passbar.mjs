import { floorTolerance } from "./matrix.mjs";
import { summarize } from "./scoring.mjs";

/** @typedef {import("./dataset.mjs").EvalCase} EvalCase */
/** @typedef {import("./matrix.mjs").MatrixEntry} MatrixEntry */
/** @typedef {import("./run-score.mjs").AnswerCaseResult} AnswerCaseResult */
/** @typedef {import("./run-score.mjs").ModelResult} ModelResult */
/** @typedef {import("./run-score.mjs").ScoredRun} ScoredRun */
/** @typedef {import("./run-score.mjs").TriggerResult} TriggerResult */

/**
 * The figures of one skill on one model. Recall and precision are `undefined`
 * when no case backs them.
 * @typedef {object} SkillStat
 * @property {number | undefined} recall
 * @property {number | undefined} precision
 * @property {number} expectedCases
 * @property {number} pickedCases
 * @property {number} invented
 */

/**
 * The stats of every skill a model met, by skill name.
 * @typedef {Record<string, SkillStat>} SkillStats
 */

/**
 * What the bar reads of a scored case.
 * @typedef {object} Outcome
 * @property {boolean} pass
 * @property {boolean} [skipped]
 */

/**
 * One reason a run fails the pass bar.
 * @typedef {object} Failure
 * @property {string} rule
 * @property {string} model
 * @property {string} [id]
 * @property {string} [skill]
 * @property {string} message
 */

/**
 * @typedef {object} PassBarOptions
 * @property {ScoredRun} [against] The run of `main`'s skills.
 * @property {Set<string>} [touched] The skills the floors apply to; all when unset.
 * @property {Set<string>} [newCases] The cases that must pass on every model.
 */

/**
 * @typedef {object} PassBar
 * @property {Failure[]} failures
 * @property {{ model: MatrixEntry, skills: SkillStats }[]} perModel
 * @property {boolean} passed
 */

export const FLOORS = { recall: 0.8, precision: 0.7 };
export const MAX_CORPUS_DROP = 0.02;
const EPSILON = 1e-9;
/** @type {("recall" | "precision")[]} */
const METRICS = ["recall", "precision"];

/**
 * @param {EvalCase} evalCase
 * @returns {Set<string>}
 */
function allowedOf(evalCase) {
  return new Set([
    ...evalCase.expect.skills,
    ...(evalCase.expect.acceptable ?? []),
  ]);
}

/**
 * @param {number} part
 * @param {number} whole
 * @returns {number | undefined}
 */
function ratio(part, whole) {
  return whole === 0 ? undefined : part / whole;
}

/**
 * Per skill: recall over the cases that expect it, precision over the cases
 * where the model picked it, and the invented API names in its answers cases.
 * @param {ModelResult} result
 * @param {EvalCase[]} cases
 * @returns {SkillStats}
 */
export function skillStats(result, cases) {
  const byId = new Map(cases.map((item) => [item.id, item]));
  const scored = result.trigger.filter((item) => !item.skipped && !item.error);
  const names = new Set([
    ...scored.flatMap((item) => [...item.expected, ...item.predicted]),
    ...result.answers.flatMap((item) => byId.get(item.id)?.expect.skills ?? []),
  ]);
  return Object.fromEntries(
    [...names]
      .sort((left, right) => left.localeCompare(right))
      .map((name) => {
        const expected = scored.filter((item) => item.expected.includes(name));
        const picked = scored.filter((item) => item.predicted.includes(name));
        const correct = picked.filter(
          (item) =>
            item.expected.includes(name) ||
            allowedOf(byId.get(item.id)).has(name),
        );
        const invented = result.answers
          .filter((item) => byId.get(item.id)?.expect.skills.includes(name))
          .flatMap((item) => item.runs)
          .reduce((sum, run) => sum + (run.invented ?? 0), 0);
        return [
          name,
          {
            recall: ratio(
              expected.filter((item) => item.predicted.includes(name)).length,
              expected.length,
            ),
            precision: ratio(correct.length, picked.length),
            expectedCases: expected.length,
            pickedCases: picked.length,
            invented,
          },
        ];
      }),
  );
}

/**
 * @param {ModelResult} result
 * @returns {string[]} The ids of the cases left without an answer.
 */
function unanswered(result) {
  return [
    ...result.trigger.filter((item) => item.error === "no answer file"),
    ...result.answers.filter((item) => item.runs.some((run) => run.missing)),
  ].map((item) => item.id);
}

/**
 * @param {ModelResult} result
 * @returns {Failure[]}
 */
function missingFailures(result) {
  const model = result.model.id;
  const absent = unanswered(result);
  const broken = result.trigger.filter(
    (item) => item.error && item.error !== "no answer file",
  );
  return [
    ...(absent.length
      ? [
          {
            rule: "missing-answer",
            model,
            message: `${absent.length} case(s) have no answer file: ${absent.join(", ")}`,
          },
        ]
      : []),
    ...broken.map((item) => ({
      rule: "bad-reply",
      model,
      id: item.id,
      message: `trigger reply not readable: ${item.error}`,
    })),
  ];
}

/**
 * @param {ModelResult} result
 * @returns {Map<string, Outcome>}
 */
function passes(result) {
  /** @type {Map<string, Outcome>} */
  const outcomes = new Map();
  for (const item of result.trigger) outcomes.set(`trigger:${item.id}`, item);
  for (const item of result.answers) outcomes.set(`answers:${item.id}`, item);
  return outcomes;
}

/**
 * What keeps `main`'s run from showing the regressions of a model: it lacks
 * the model, or an answer to a case the current run scores.
 * @param {ModelResult} current
 * @param {ModelResult | undefined} against
 * @returns {Failure[]}
 */
function baselineFailures(current, against) {
  /** @param {"trigger" | "answers"} mode */
  const scored = (mode) => new Set(current[mode].map((item) => item.id));
  const [trigger, answers] = [scored("trigger"), scored("answers")];
  const absent =
    against &&
    unanswered({
      model: against.model,
      trigger: against.trigger.filter((item) => trigger.has(item.id)),
      answers: against.answers.filter((item) => answers.has(item.id)),
    });
  if (absent?.length === 0) return [];
  return [
    {
      rule: "no-baseline",
      model: current.model.id,
      message: absent
        ? `main's run has no answer file for ${absent.length} case(s), so a regression cannot show: ${absent.join(", ")}`
        : "main's run lacks this model, so a regression cannot show",
    },
  ];
}

/**
 * @param {ModelResult} current
 * @param {ModelResult} against
 * @returns {Failure[]}
 */
function regressionFailures(current, against) {
  const before = passes(against);
  return [...passes(current)]
    .filter(([key, item]) => before.get(key)?.pass && !item.pass)
    .map(([key]) => ({
      rule: "regression",
      model: current.model.id,
      id: key.split(":")[1],
      message: `${key} passed on main and fails now`,
    }));
}

/**
 * @param {ModelResult} current
 * @param {Set<string>} newCases
 * @returns {Failure[]}
 */
function newCaseFailures(current, newCases) {
  return [...passes(current)]
    .filter(
      ([key, item]) =>
        newCases.has(key.split(":")[1]) && !item.pass && !item.skipped,
    )
    .map(([key]) => ({
      rule: "new-case",
      model: current.model.id,
      id: key.split(":")[1],
      message: `new case ${key} fails`,
    }));
}

/**
 * Two decimals, or up to four when rounding to two would change the figure.
 * @param {number} value
 * @returns {string}
 */
function figure(value) {
  return value.toFixed(4).replace(/0{1,2}$/, "");
}

/**
 * @param {MatrixEntry} model
 * @param {SkillStats} stats
 * @param {Set<string> | undefined} touched
 * @returns {Failure[]}
 */
function floorFailures(model, stats, touched) {
  const tolerance = floorTolerance(model);
  const minRecall = FLOORS.recall - tolerance;
  const minPrecision = FLOORS.precision - tolerance;
  return Object.entries(stats)
    .filter(([name]) => !touched || touched.has(name))
    .flatMap(([skill, stat]) =>
      [
        ...(stat.recall !== undefined && stat.recall + EPSILON < minRecall
          ? [`recall ${figure(stat.recall)} is under ${minRecall.toFixed(1)}`]
          : []),
        ...(stat.precision !== undefined &&
        stat.precision + EPSILON < minPrecision
          ? [
              `precision ${figure(stat.precision)} is under ${minPrecision.toFixed(1)}`,
            ]
          : []),
        ...(stat.invented > 0
          ? [`${stat.invented} invented API name(s) in its answers`]
          : []),
      ].map((message) => ({
        rule: message.includes("invented") ? "invented" : "floor",
        model: model.id,
        skill,
        message: `${skill}: ${message}`,
      })),
    );
}

/**
 * @param {ModelResult} result
 * @param {Set<string>} ids
 * @returns {import("./scoring.mjs").ScoreSummary}
 */
function commonSummary(result, ids) {
  const scores = result.trigger.filter((item) => ids.has(item.id));
  return summarize(scores);
}

/**
 * @param {ModelResult} current
 * @param {ModelResult} against
 * @returns {Failure[]}
 */
function corpusFailures(current, against) {
  const scored = new Set(current.trigger.map((item) => item.id));
  const ids = new Set(
    against.trigger.map((item) => item.id).filter((id) => scored.has(id)),
  );
  const now = commonSummary(current, ids);
  const before = commonSummary(against, ids);
  return METRICS.filter(
    (metric) => before[metric] - now[metric] > MAX_CORPUS_DROP + EPSILON,
  ).map((metric) => ({
    rule: "corpus-drop",
    model: current.model.id,
    message: `full-corpus ${metric} fell from ${figure(before[metric])} to ${figure(now[metric])}`,
  }));
}

/**
 * Applies the pass bar of decisions 19 to 21 and 23 to a scored run:
 * at least one scored case, no regression against `main`'s run, which must hold
 * each model and an answer for each case both runs share, every new case passing
 * on every model, the per-skill floors and invented-name rule for the touched
 * skills, and at most a 2-point drop of the full-corpus means, over the cases
 * both runs hold.
 * @param {ScoredRun} current
 * @param {PassBarOptions} [options]
 * @returns {PassBar}
 */
export function applyPassBar(current, options = {}) {
  const { against, touched, newCases = new Set() } = options;
  /** @param {ModelResult} model */
  const comparable = (model) =>
    against?.models.find((item) => item.model.id === model.model.id);
  const perModel = current.models.map((result) => ({
    model: result.model,
    skills: skillStats(result, current.manifest.cases),
  }));
  const failures = current.models.flatMap((result, index) => {
    const before = comparable(result);
    return [
      ...missingFailures(result),
      ...(against ? baselineFailures(result, before) : []),
      ...(before ? regressionFailures(result, before) : []),
      ...(before ? corpusFailures(result, before) : []),
      ...newCaseFailures(result, newCases),
      ...floorFailures(result.model, perModel[index].skills, touched),
    ];
  });
  if (!current.models.some((item) => item.trigger.length + item.answers.length))
    failures.push({
      rule: "no-case",
      model: "all",
      message: "the run scored no case",
    });
  return { failures, perModel, passed: failures.length === 0 };
}
