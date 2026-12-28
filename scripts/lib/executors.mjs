import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

import { codexEnv, codexInvocation } from "./codex.mjs";
import {
  EXECUTOR_FILE,
  errorFile,
  listTasks,
  readAnswer,
  readManifest,
  readRequest,
  writeAnswer,
} from "./requests.mjs";
import { spawnRun } from "./spawn.mjs";
import { parseJson } from "../../plugin/scripts/lib/json.mjs";
import { fieldOf, readJsonSafe } from "../../plugin/scripts/lib/safe-read.mjs";
import { isRecord, isText } from "../../plugin/scripts/lib/values.mjs";

/** @typedef {import("./matrix.mjs").MatrixEntry} MatrixEntry */
/** @typedef {import("./model.mjs").ModelRequest} ModelRequest */
/** @typedef {import("./requests.mjs").RunTask} RunTask */
/** @typedef {import("./spawn.mjs").SpawnRunner} SpawnRunner */

/**
 * A command line and the text it reads on stdin.
 * @typedef {object} Invocation
 * @property {string[]} args
 * @property {string} input
 */

/**
 * What an executor returned for a request: the reply and the models the CLI says served it.
 * @typedef {object} ExecutorReply
 * @property {string} text
 * @property {string[]} models
 */

/**
 * The binary to run per executor name.
 * @typedef {Record<string, string>} ExecutorBins
 */

/**
 * @typedef {object} ExecOptions
 * @property {number} [jobs]
 * @property {number} [timeoutMs]
 * @property {ExecutorBins} [bins]
 * @property {SpawnRunner} [run]
 */

/**
 * @typedef {object} ExecContext
 * @property {SpawnRunner} run
 * @property {ExecutorBins} bins
 * @property {number} timeoutMs
 * @property {string} codexHome
 * @property {AbortSignal} signal
 */

/**
 * A task that failed after its retry and the message of its last error.
 * @typedef {object} ExecFailure
 * @property {RunTask} task
 * @property {string} error
 */

/**
 * @typedef {object} ExecResult
 * @property {number} executed
 * @property {ExecFailure[]} failed
 * @property {string[]} missing The executors whose CLI was not found; their tasks stay pending.
 */

/**
 * `executor.json`: how a model's answers were produced.
 * @typedef {object} ExecutorRecord
 * @property {string} executor
 * @property {string | null} requestedModel
 * @property {string | null} effort
 * @property {string[]} observedModels
 * @property {string} cli
 * @property {string[]} sanitization
 * @property {string} at
 */

/**
 * The record of a model as read back: only the fields that hold what they
 * should (a run writes all of them, a hand-written file may hold some), and
 * nothing when no run wrote it yet.
 * @typedef {Partial<ExecutorRecord>} StoredExecutorRecord
 */

export const DEFAULT_JOBS = 4;
const DEFAULT_TIMEOUT_MS = 300_000;
const ATTEMPTS = 2;
const SCRUBBED_ENV_RE =
  /^(?:CLAUDECODE|CLAUDE_(?!(?:CONFIG_DIR|CODE_OAUTH_TOKEN)$).*|AI_AGENT)$/;
const CLI_DEFAULT = "CLI default";
/** @type {NodeJS.Signals[]} */
const STOP_SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"];

/**
 * What each local executor does so that none loads the user's own setup.
 * @type {Record<string, string[]>}
 */
export const SANITIZATION = {
  __proto__: null,
  claude: [
    "empty temporary working directory",
    "--setting-sources '' (no user, project or local settings, CLAUDE.md or plugins)",
    "--disable-slash-commands (no skills)",
    "--tools '' (no tools)",
    "--strict-mcp-config (no MCP servers)",
    "--system-prompt-file replaces the default system prompt",
    "--no-session-persistence",
    "CLAUDECODE and CLAUDE_* variables removed from the environment, except the configuration directory and the login token",
  ],
  codex: [
    "empty temporary working directory",
    "HOME and CODEX_HOME are a temporary directory holding only a link to auth.json and an empty config.toml (no AGENTS.md, skills, memories or plugins)",
    "no list of the skills built into the CLI",
    "--ignore-user-config and --ignore-rules",
    "--ephemeral and a read-only sandbox",
    "no shell, image viewer, subagents or web search",
    "only PATH, locale, temporary directory, certificate and proxy variables in the environment",
    "the CLI's own default GPT model and effort",
  ],
};

/**
 * @param {NodeJS.ProcessEnv} env
 * @returns {NodeJS.ProcessEnv}
 */
function scrubbedEnv(env) {
  return Object.fromEntries(
    Object.entries(env).filter(([name]) => !SCRUBBED_ENV_RE.test(name)),
  );
}

/**
 * The `claude -p` call for one request, as a command line and its stdin.
 * @param {MatrixEntry} entry
 * @param {ModelRequest} request
 * @param {string} systemFile
 * @returns {Invocation}
 */
export function claudeInvocation(entry, request, systemFile) {
  return {
    args: [
      "-p",
      "--model",
      entry.model,
      ...(entry.effort ? ["--effort", entry.effort] : []),
      "--setting-sources",
      "",
      "--disable-slash-commands",
      "--tools",
      "",
      "--strict-mcp-config",
      "--no-session-persistence",
      "--system-prompt-file",
      systemFile,
      "--output-format",
      "json",
      ...(request.schema
        ? ["--json-schema", JSON.stringify(request.schema)]
        : []),
    ],
    input: request.user,
  };
}

/**
 * The reason claude printed on stdout as JSON before it failed, or `error`.
 * @param {unknown} error
 * @returns {unknown}
 */
function claudeFailure(error) {
  try {
    const result = parseJson(String(fieldOf(error, "stdout")));
    return isRecord(result) && result.is_error ? reportedError(result) : error;
  } catch {
    return error;
  }
}

/**
 * @param {Record<string, unknown>} result
 * @returns {Error}
 */
function reportedError(result) {
  return new Error(`claude reported an error: ${String(result.result)}`);
}

/**
 * @param {string} stdout
 * @returns {ExecutorReply}
 */
function parseClaude(stdout) {
  const result = parseJson(stdout);
  if (!isRecord(result)) throw new Error("claude printed no JSON object");
  if (result.is_error) throw reportedError(result);
  if (!isText(result.result)) throw new Error("claude gave no result text");
  return {
    text: result.result,
    models: isRecord(result.modelUsage) ? Object.keys(result.modelUsage) : [],
  };
}

/**
 * @param {ExecContext} context
 * @param {MatrixEntry} entry
 * @param {ModelRequest} request
 * @param {string} scratch
 * @returns {Promise<ExecutorReply>}
 */
async function runClaude(context, entry, request, scratch) {
  const systemFile = join(scratch, "system.txt");
  writeFileSync(systemFile, request.system);
  const { args, input } = claudeInvocation(entry, request, systemFile);
  try {
    const { stdout } = await context.run({
      command: context.bins.claude,
      args,
      input,
      env: scrubbedEnv(process.env),
      cwd: scratch,
      timeoutMs: context.timeoutMs,
      signal: context.signal,
    });
    return parseClaude(stdout);
  } catch (error) {
    throw claudeFailure(error);
  }
}

/**
 * @param {ExecContext} context
 * @param {MatrixEntry} entry
 * @param {ModelRequest} request
 * @param {string} scratch
 * @returns {Promise<ExecutorReply>}
 */
async function runCodex(context, entry, request, scratch) {
  const files = {
    out: join(scratch, "reply.txt"),
    schema: join(scratch, "schema.json"),
  };
  if (request.schema)
    writeFileSync(files.schema, JSON.stringify(request.schema));
  const { args, input } = codexInvocation(entry, request, files);
  await context.run({
    command: context.bins.codex,
    args,
    input,
    env: codexEnv(process.env, context.codexHome),
    cwd: scratch,
    timeoutMs: context.timeoutMs,
    signal: context.signal,
  });
  return { text: readFileSync(files.out, "utf8"), models: [] };
}

/**
 * @typedef {(context: ExecContext, entry: MatrixEntry, request: ModelRequest, scratch: string) => Promise<ExecutorReply>} Runner
 */

/** @type {Record<string, Runner>} */
const RUNNERS = { __proto__: null, claude: runClaude, codex: runCodex };

/**
 * @param {ExecutorBins} bins
 * @param {string} executor
 * @returns {string | undefined}
 */
function binOf(bins, executor) {
  return Object.hasOwn(bins, executor) ? bins[executor] : undefined;
}

/**
 * @param {ExecContext} context
 * @param {MatrixEntry} entry
 * @param {ModelRequest} request
 * @returns {Promise<ExecutorReply>}
 */
async function execute(context, entry, request) {
  const scratch = mkdtempSync(join(tmpdir(), "ajs-eval-job-"));
  try {
    const run = RUNNERS[entry.executor];
    const reply = await run(context, entry, request, scratch);
    if (!reply.text.trim())
      throw new Error(`${entry.executor} gave an empty reply`);
    return reply;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/**
 * Whether `error` is the spawn of `command` failing because no such program exists.
 * @param {unknown} error
 * @param {string} command
 * @returns {boolean}
 */
function isMissingCli(error, command) {
  return (
    error instanceof Error &&
    fieldOf(error, "code") === "ENOENT" &&
    fieldOf(error, "syscall") === `spawn ${command}`
  );
}

/**
 * @param {ExecContext} context
 * @param {MatrixEntry} entry
 * @param {ModelRequest} request
 * @returns {Promise<ExecutorReply>}
 */
async function attempt(context, entry, request) {
  /** @type {unknown} */
  let last;
  for (let tries = 0; tries < ATTEMPTS; tries += 1) {
    try {
      return await execute(context, entry, request);
    } catch (error) {
      if (
        context.signal.aborted ||
        isMissingCli(error, binOf(context.bins, entry.executor))
      )
        throw error;
      last = error;
    }
  }
  throw last;
}

/**
 * @param {string} root
 * @returns {string}
 */
function prepareCodexHome(root) {
  const home = join(root, "codex-home");
  mkdirSync(home, { recursive: true });
  writeFileSync(join(home, "config.toml"), "");
  const source = join(
    process.env.CODEX_HOME ?? join(homedir(), ".codex"),
    "auth.json",
  );
  if (existsSync(source)) symlinkSync(source, join(home, "auth.json"));
  return home;
}

/**
 * @template T
 * @param {T[]} items
 * @param {number} limit
 * @param {(item: T) => Promise<void>} worker
 * @returns {Promise<void>}
 */
export async function pool(items, limit, worker) {
  const queue = [...items];
  const workers = Array.from(
    { length: Math.min(limit, queue.length) },
    async () => {
      while (queue.length) await worker(queue.shift());
    },
  );
  await Promise.all(workers);
}

/**
 * @param {unknown} model
 * @returns {model is Record<string, unknown>}
 */
function isListedModel(model) {
  return isRecord(model) && model.visibility === "list";
}

/**
 * The listed model with the lowest `priority` in the Codex CLI's cache, none
 * when the cache does not tell.
 * @param {string} home
 * @returns {string[]}
 */
function codexDefaultModel(home) {
  const models = fieldOf(
    readJsonSafe(join(home, "models_cache.json")),
    "models",
  );
  if (!Array.isArray(models)) return [];
  const listed = models.filter(isListedModel);
  const [first] = listed.sort(
    (left, right) => Number(left.priority) - Number(right.priority),
  );
  return first && isText(first.slug) ? [first.slug] : [];
}

/**
 * @param {string} dir
 * @param {MatrixEntry} entry
 * @returns {StoredExecutorRecord}
 */
function readExecutorRecord(dir, entry) {
  const file = join(dir, entry.id, EXECUTOR_FILE);
  const data = existsSync(file) ? readJsonSafe(file) : null;
  /** @type {StoredExecutorRecord} */
  const record = {};
  const executor = fieldOf(data, "executor");
  if (isText(executor)) record.executor = executor;
  const requestedModel = fieldOf(data, "requestedModel");
  if (isText(requestedModel) || requestedModel === null)
    record.requestedModel = requestedModel;
  const effort = fieldOf(data, "effort");
  if (isText(effort) || effort === null) record.effort = effort;
  const observedModels = fieldOf(data, "observedModels");
  if (Array.isArray(observedModels))
    record.observedModels = observedModels.filter(isText);
  const cli = fieldOf(data, "cli");
  if (isText(cli)) record.cli = cli;
  const sanitization = fieldOf(data, "sanitization");
  if (Array.isArray(sanitization))
    record.sanitization = sanitization.filter(isText);
  const at = fieldOf(data, "at");
  if (isText(at)) record.at = at;
  return record;
}

/**
 * @param {string} bin
 * @returns {string}
 */
function cliVersion(bin) {
  try {
    return execFileSync(bin, ["--version"], { encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
}

/**
 * A record field once another executor or effort added its own value to it.
 * @param {string | null | undefined} before
 * @param {string | null} now
 * @returns {string | null}
 */
function joined(before, now) {
  if (before === undefined || before === now) return now;
  const values = (before ?? CLI_DEFAULT).split(", ");
  return [...new Set([...values, now ?? CLI_DEFAULT])].join(", ");
}

/**
 * @param {string} dir
 * @param {MatrixEntry} entry
 * @param {{ bins: ExecutorBins, observed: string[], at: string }} seen
 * @returns {void}
 */
function writeExecutorRecord(dir, entry, { bins, observed, at }) {
  const previous = readExecutorRecord(dir, entry);
  const record = {
    executor: joined(previous.executor, entry.executor),
    requestedModel: joined(previous.requestedModel, entry.model),
    effort: joined(previous.effort, entry.effort),
    observedModels: [
      ...new Set([...(previous.observedModels ?? []), ...observed]),
    ],
    cli: joined(previous.cli, cliVersion(binOf(bins, entry.executor))),
    sanitization: SANITIZATION[entry.executor],
    at,
  };
  mkdirSync(join(dir, entry.id), { recursive: true });
  writeFileSync(
    join(dir, entry.id, EXECUTOR_FILE),
    `${JSON.stringify(record, null, 2)}\n`,
  );
}

/**
 * Answers every pending task of a prepared run through the local CLIs
 * (`claude -p`, `codex exec`), in sanitized directories. Tasks that already
 * have an answer file are skipped, so an interrupted run resumes. Returns the
 * tasks that failed after a retry; each leaves an `.error.txt` beside it. An
 * executor whose CLI is not found is called no more: it is listed in
 * `missing`, and its tasks stay pending with no error file or `executor.json`.
 * A model whose answers came from elsewhere keeps its record: a run adds itself
 * to it only once it answered. SIGINT, SIGTERM and SIGHUP stop the CLIs, remove
 * the temporary directories, keep the finished answers and then end the process.
 * @param {object} run
 * @param {string} run.dir
 * @param {string[]} [run.models] The matrix ids to answer; all of the run's by default.
 * @param {ExecOptions} [run.options]
 * @returns {Promise<ExecResult>}
 */
export async function execRun({ dir, models, options = {} }) {
  const {
    jobs = DEFAULT_JOBS,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    bins = { claude: "claude", codex: "codex" },
    run = spawnRun,
  } = options;
  const manifest = readManifest(dir);
  const wanted = new Set(models ?? manifest.models.map((entry) => entry.id));
  const root = mkdtempSync(join(tmpdir(), "ajs-eval-exec-"));
  const controller = new AbortController();
  const { signal } = controller;
  /** @type {NodeJS.Signals | undefined} */
  let stopSignal;
  /** @param {NodeJS.Signals} name */
  const onStop = (name) => {
    stopSignal = name;
    controller.abort();
  };
  for (const name of STOP_SIGNALS) process.on(name, onStop);
  const codexHome = prepareCodexHome(root);
  const context = { run, bins, timeoutMs, codexHome, signal };
  /** @type {Map<string, string[]>} */
  const observed = new Map();
  /** @type {ExecFailure[]} */
  const failed = [];
  /** @type {Set<string>} */
  const missing = new Set();
  /** @type {Set<string>} */
  const answered = new Set();
  const pending = listTasks(manifest).filter(
    (task) => wanted.has(task.model) && readAnswer(dir, task) === undefined,
  );
  try {
    await pool(pending, jobs, async (task) => {
      const entry = manifest.models.find((item) => item.id === task.model);
      if (signal.aborted || missing.has(entry.executor)) return;
      try {
        const { text, models: seen } = await attempt(
          context,
          entry,
          readRequest(dir, task),
        );
        writeAnswer(dir, task, text);
        answered.add(entry.id);
        rmSync(errorFile(dir, task), { force: true });
        observed.set(entry.id, [...(observed.get(entry.id) ?? []), ...seen]);
      } catch (error) {
        if (signal.aborted) return;
        if (isMissingCli(error, binOf(bins, entry.executor))) {
          missing.add(entry.executor);
          return;
        }
        const message = error instanceof Error ? error.message : String(error);
        writeFileSync(errorFile(dir, task), `${message}\n`);
        failed.push({ task, error: message });
      }
    });
  } finally {
    for (const entry of manifest.models.filter(
      (item) => item.executor === "codex" && !item.model,
    ))
      observed.set(entry.id, codexDefaultModel(context.codexHome));
    rmSync(root, { recursive: true, force: true });
  }
  const at = new Date().toISOString();
  for (const entry of manifest.models.filter(
    (item) =>
      wanted.has(item.id) &&
      !missing.has(item.executor) &&
      (answered.has(item.id) ||
        (!signal.aborted && !existsSync(join(dir, item.id, EXECUTOR_FILE)))),
  ))
    writeExecutorRecord(dir, entry, {
      bins,
      observed: observed.get(entry.id) ?? [],
      at,
    });
  for (const name of STOP_SIGNALS) process.off(name, onStop);
  if (stopSignal) process.kill(process.pid, stopSignal);
  const skipped = pending.filter((task) => readAnswer(dir, task) === undefined);
  return {
    executed: pending.length - skipped.length,
    failed,
    missing: [...missing],
  };
}

/**
 * @param {string} dir
 * @param {MatrixEntry[]} models
 * @returns {Map<string, StoredExecutorRecord>}
 */
export function readExecutorRecords(dir, models) {
  return new Map(
    models.map((entry) => [entry.id, readExecutorRecord(dir, entry)]),
  );
}
