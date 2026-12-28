import { readdirSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { loadCases, minimumGaps, unsupportedMentions } from "./cases.mjs";
import { CENTRAL_FILES, loadDataset } from "./dataset.mjs";
import { execRun, readExecutorRecords } from "./executors.mjs";
import { computeLift, formatLift } from "./lift.mjs";
import { parseModels } from "./matrix.mjs";
import { applyPassBar } from "./passbar.mjs";
import { formatEvalReport } from "./report.mjs";
import {
  DEFAULT_RUNS,
  MODES,
  listTasks,
  readManifest,
  writeRun,
} from "./requests.mjs";
import { scoreRun } from "./run-score.mjs";
import { rubricErrorsOf, skillRubricErrors } from "./rubric.mjs";
import { verifyText } from "./verify.mjs";
import {
  EXIT,
  fail,
  hasCorpusOption,
  knownIds,
  listOption,
  loadSkills,
  parseCount,
  projectDir,
  selectCases,
} from "./eval-options.mjs";

/** @typedef {import("./eval-options.mjs").EvalValues} EvalValues */
/** @typedef {import("./matrix.mjs").MatrixEntry} MatrixEntry */
/** @typedef {import("./requests.mjs").Manifest} Manifest */
/** @typedef {import("./run-score.mjs").RunVerifier} RunVerifier */

const PLUGIN_SKILLS_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "plugin",
  "skills",
);
const DEFAULT_TIMEOUT_SECONDS = 300;
const MILLISECONDS = 1000;

/**
 * @param {string[]} positionals
 * @param {number} index
 * @param {string} what
 * @returns {string}
 */
function requireDir(positionals, index, what) {
  const dir = positionals[index];
  if (!dir) fail(`expected ${what}`);
  return resolve(dir);
}

/**
 * @param {string | undefined} value
 * @returns {MatrixEntry[]}
 */
function modelList(value) {
  try {
    return parseModels(value);
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error));
  }
}

/**
 * @param {string | undefined} value
 * @param {string} name
 * @param {string[]} known
 * @returns {string[]}
 */
const idsOfRun = (value, name, known) =>
  knownIds(value, name, known, "the run has");

/**
 * @param {EvalValues} values
 * @param {Manifest} manifest
 * @returns {MatrixEntry[]}
 */
function modelsOfRun(values, { models }) {
  const ids = idsOfRun(
    values.models,
    "models",
    models.map((entry) => entry.id),
  );
  return ids.length ? models.filter((entry) => ids.includes(entry.id)) : models;
}

/**
 * @param {EvalValues} values
 * @returns {Promise<number>}
 */
export async function prepare(values) {
  if (!values.out) fail("prepare needs --out <dir>");
  const modes = [...new Set(listOption(values.modes))];
  if (modes.some((mode) => !MODES.includes(mode)))
    fail(`--modes takes ${MODES.join(", ")}`);
  const skills = await loadSkills(values);
  const { selected } = selectCases(values, skills);
  if (!selected.length) fail("no case matches --only/--area");
  writeRun({
    dir: resolve(values.out),
    cases: selected,
    skills,
    models: modelList(values.models),
    options: {
      modes: modes.length ? modes : MODES,
      runs: {
        ...DEFAULT_RUNS,
        answers: parseCount(values.runs, "runs", DEFAULT_RUNS.answers),
      },
      withSkills: !values["no-skills"],
    },
  });
  return EXIT.ok;
}

/**
 * A name is looked up on PATH; a path is resolved here, since each call runs in
 * a directory of its own.
 * @param {string} bin
 * @returns {string}
 */
const binPath = (bin) => (basename(bin) === bin ? bin : resolve(bin));

/**
 * @param {EvalValues} values
 * @param {string[]} positionals
 * @returns {Promise<number>}
 */
export async function exec(values, positionals) {
  const dir = requireDir(positionals, 1, "the run directory");
  const { failed, missing } = await execRun({
    dir,
    models: modelsOfRun(values, readManifest(dir)).map((entry) => entry.id),
    options: {
      jobs: parseCount(values.jobs, "jobs", undefined),
      bins: {
        claude: binPath(values["claude-bin"] ?? "claude"),
        codex: binPath(values["codex-bin"] ?? "codex"),
      },
      timeoutMs:
        parseCount(values.timeout, "timeout", DEFAULT_TIMEOUT_SECONDS) *
        MILLISECONDS,
    },
  });
  for (const { task, error } of failed)
    process.stderr.write(
      `${task.model} ${task.mode} ${task.caseId} run ${task.run}: ${error}\n`,
    );
  for (const executor of missing)
    process.stderr.write(
      `error: the ${executor} CLI is not installed or not on PATH: install it and log in, or pass --${executor}-bin <path>; its models' requests stay pending (leave them out with --models)\n`,
    );
  return failed.length || missing.length ? EXIT.failed : EXIT.ok;
}

/**
 * @param {Manifest} manifest
 * @returns {string[]}
 */
function attentionOf(manifest) {
  const covered = new Set(listTasks(manifest).map((task) => task.caseId));
  const skipped = manifest.cases.filter((item) => !covered.has(item.id));
  return skipped.length
    ? [
        `${skipped.length} case(s) skipped, no expected skill in the corpus: ${skipped.map((item) => item.id).join(", ")}`,
      ]
    : [];
}

/**
 * @param {EvalValues} values
 * @param {string[]} positionals
 * @returns {Promise<number>}
 */
export async function score(values, positionals) {
  const dir = requireDir(positionals, 1, "the run directory");
  if (values.against === "") fail("--against needs the run of main's skills");
  const verifyOptions = {
    project: projectDir(values),
    offline: Boolean(values.offline),
  };
  /** @type {RunVerifier} */
  const verify = (answer) => verifyText(answer, verifyOptions);
  const whole = readManifest(dir);
  const caseIds = whole.cases.map((item) => item.id);
  const only = idsOfRun(values.only, "only", caseIds);
  const newCases = idsOfRun(values["new-cases"], "new-cases", caseIds);
  const touched = idsOfRun(
    values.touched,
    "touched",
    whole.corpus.map((skill) => skill.name),
  );
  const manifest = {
    ...whole,
    models: modelsOfRun(values, whole),
    cases: whole.cases.filter((item) => !only.length || only.includes(item.id)),
  };
  const scored = await scoreRun(dir, manifest, verify);
  const againstDir = values.against ? resolve(values.against) : undefined;
  const against = againstDir
    ? await scoreRun(againstDir, readManifest(againstDir), verify)
    : undefined;
  const bar = applyPassBar(scored, {
    against,
    touched: touched.length ? new Set(touched) : undefined,
    newCases: new Set(newCases),
  });
  if (values.json)
    process.stdout.write(`${JSON.stringify({ bar, scored }, null, 2)}\n`);
  else if (values.report)
    process.stdout.write(
      `${formatEvalReport({
        scored,
        bar,
        records: readExecutorRecords(dir, manifest.models),
        notes: { touched, attention: attentionOf(manifest) },
      })}\n`,
    );
  else
    for (const failure of bar.failures)
      process.stdout.write(
        `${failure.model} [${failure.rule}] ${failure.message}\n`,
      );
  return bar.passed ? EXIT.ok : EXIT.failed;
}

/**
 * @param {EvalValues} values
 * @param {string[]} positionals
 * @returns {Promise<number>}
 */
export async function lift(values, positionals) {
  const [withDir, withoutDir] = [1, 2].map((index) =>
    requireDir(positionals, index, "the with-skills and without-skills runs"),
  );
  const verifyOptions = {
    project: projectDir(values),
    offline: Boolean(values.offline),
  };
  /** @type {RunVerifier} */
  const verify = (answer) => verifyText(answer, verifyOptions);
  const rows = computeLift(
    await scoreRun(withDir, readManifest(withDir), verify),
    await scoreRun(withoutDir, readManifest(withoutDir), verify),
  );
  process.stdout.write(
    values.json
      ? `${JSON.stringify(rows, null, 2)}\n`
      : `${formatLift(rows)}\n\nNo lift: ${
          rows
            .filter((row) => row.noLift)
            .map((row) => row.skill)
            .join(", ") || "none"
        }\n`,
  );
  return EXIT.ok;
}

/**
 * @param {EvalValues} values
 * @returns {Promise<number>}
 */
export async function check(values) {
  /** @type {string[]} */
  const problems = [];
  for (const file of values.cases ? [resolve(values.cases)] : CENTRAL_FILES)
    try {
      loadDataset(file);
    } catch (error) {
      problems.push(error instanceof Error ? error.message : String(error));
    }
  problems.push(
    ...rubricErrorsOf(
      readdirSync(PLUGIN_SKILLS_DIR, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name),
    ),
  );
  if (hasCorpusOption(values)) {
    const skills = await loadSkills(values, { defaultProject: false });
    problems.push(...skillRubricErrors(skills));
    try {
      const { cases } = loadCases({
        skills,
        centralFile: values.cases ? resolve(values.cases) : undefined,
      });
      for (const gap of minimumGaps(cases, skills))
        problems.push(`${gap.skill} lacks ${gap.missing.join("; ")}`);
      for (const { id, name } of unsupportedMentions(cases, skills))
        problems.push(`case ${id} expects "${name}", which no skill contains`);
    } catch (error) {
      problems.push(error instanceof Error ? error.message : String(error));
    }
  }
  for (const problem of problems) process.stderr.write(`${problem}\n`);
  return problems.length ? EXIT.failed : EXIT.ok;
}
