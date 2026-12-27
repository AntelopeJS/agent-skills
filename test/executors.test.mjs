import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";

import { codexInvocation, codexPrompt } from "../scripts/lib/codex.mjs";
import {
  claudeInvocation,
  execRun,
  readExecutorRecords,
  spawnRun,
} from "../scripts/lib/executors.mjs";
import { MATRIX } from "../scripts/lib/matrix.mjs";
import { listTasks, readAnswer, writeRun } from "../scripts/lib/requests.mjs";
import {
  caseOf,
  makeTempDir,
  removeDir,
  skillOf,
  writeFile,
} from "./helpers.mjs";
import { exists, readJson } from "./helpers/read.mjs";

const [OPUS, SONNET, CODEX] = MATRIX;
const REQUEST = {
  system: "System text",
  user: "User text",
  schema: { type: "object" },
};

void test("claude runs with no settings, skills, tools or MCP and reads the user prompt from stdin", () => {
  const { args, input } = claudeInvocation(OPUS, REQUEST, "/tmp/system.txt");

  assert.equal(input, "User text");
  assert.deepEqual(args.slice(0, 5), [
    "-p",
    "--model",
    "claude-opus-5-5",
    "--effort",
    "low",
  ]);
  for (const flag of [
    ["--setting-sources", ""],
    ["--tools", ""],
    ["--system-prompt-file", "/tmp/system.txt"],
  ])
    assert.equal(args[args.indexOf(flag[0]) + 1], flag[1]);
  for (const flag of [
    "--disable-slash-commands",
    "--strict-mcp-config",
    "--no-session-persistence",
  ])
    assert.ok(args.includes(flag));
  assert.equal(args[args.indexOf("--json-schema") + 1], '{"type":"object"}');
});

void test("codex ignores the user config and rules, keeps the CLI's default model and gets the system text inline", () => {
  const files = { out: "/tmp/o.txt", schema: "/tmp/s.json" };

  const { args, input } = codexInvocation(CODEX, REQUEST, files);
  const pinned = codexInvocation(
    { ...CODEX, model: "gpt-6.1-sol", effort: "high" },
    { system: "s", user: "u" },
    files,
  );

  for (const flag of ["--ignore-user-config", "--ignore-rules", "--ephemeral"])
    assert.ok(args.includes(flag));
  assert.equal(args.includes("--model"), false);
  assert.equal(args[args.indexOf("--output-schema") + 1], "/tmp/s.json");
  assert.equal(input, codexPrompt(REQUEST));
  assert.match(input, /<instructions>\nSystem text\n<\/instructions>/);
  assert.equal(pinned.args[pinned.args.indexOf("--model") + 1], "gpt-6.1-sol");
  assert.equal(pinned.args.includes("--output-schema"), false);
});

void test("codex gets no tool that runs a command, opens a file, starts an agent or searches the web", () => {
  const { args } = codexInvocation(CODEX, REQUEST, {
    out: "/tmp/o.txt",
    schema: "/tmp/s.json",
  });

  const pairs = args.map((flag, index) => `${flag} ${args[index + 1]}`);
  for (const pair of [
    "--disable shell_tool",
    "--disable unified_exec",
    "--disable view_image",
    "--config agents.enabled=false",
    '--config web_search="disabled"',
  ])
    assert.ok(pairs.includes(pair), pair);
});

/** @typedef {import("../scripts/lib/executors.mjs").SpawnCall} SpawnCall */
/** @typedef {import("../scripts/lib/executors.mjs").SpawnRunner} SpawnRunner */

/** @type {string} */
let dir;

beforeEach(() => {
  dir = join(makeTempDir(), "run");
});

afterEach(() => {
  removeDir(join(dir, ".."));
});

function prepared() {
  return writeRun({
    dir,
    cases: [caseOf("pages", ["dms-pages"])],
    skills: [skillOf("dms-pages")],
    models: [OPUS, SONNET, CODEX],
    options: { modes: ["trigger"] },
  });
}

/**
 * @param {SpawnCall[]} log
 * @param {(call: SpawnCall) => string} [behaviour]
 * @returns {SpawnRunner}
 */
function fakeRun(log, behaviour = () => '{"skills":["dms-pages"]}') {
  return async (call) => {
    log.push(call);
    if (call.command === "claude")
      return {
        stdout: JSON.stringify({
          result: behaviour(call),
          modelUsage: { "claude-opus-5-5": {} },
        }),
      };
    return { stdout: "" };
  };
}

void test("every pending task is answered by its model's executor and the observed model is recorded", async () => {
  const manifest = prepared();
  /** @type {SpawnCall[]} */
  const calls = [];

  const { failed } = await execRun({
    dir,
    models: ["claude-opus-5-5-low"],
    options: { run: fakeRun(calls) },
  });

  assert.deepEqual(failed, []);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].cwd.startsWith(dir), false);
  assert.equal(calls[0].env.CLAUDE_CODE_SESSION_ID, undefined);
  const task = listTasks(manifest).find((item) => item.model === OPUS.id);
  assert.equal(readAnswer(dir, task), '{"skills":["dms-pages"]}');
  assert.deepEqual(
    readJson(join(dir, OPUS.id, "executor.json")).observedModels,
    ["claude-opus-5-5"],
  );
});

void test("a task that already has an answer is not run again", async () => {
  prepared();
  /** @type {SpawnCall[]} */
  const calls = [];
  const options = { run: fakeRun(calls) };

  await execRun({ dir, models: [OPUS.id], options });
  await execRun({ dir, models: [OPUS.id], options });

  assert.equal(calls.length, 1);
});

void test("a failing call is retried once, then reported with an error file and no answer", async () => {
  const manifest = prepared();
  /** @type {SpawnCall[]} */
  const calls = [];
  /** @type {SpawnRunner} */
  const run = async (call) => {
    calls.push(call);
    throw new Error("boom");
  };

  const { failed } = await execRun({
    dir,
    models: [SONNET.id],
    options: { run },
  });

  assert.equal(calls.length, 2);
  assert.deepEqual(
    failed.map((item) => item.error),
    ["boom"],
  );
  const task = listTasks(manifest).find((item) => item.model === SONNET.id);
  assert.equal(readAnswer(dir, task), undefined);
  assert.ok(exists(join(dir, SONNET.id, "trigger", "pages.1.error.txt")));
});

void test("claude's error result is a failure, not an answer", async () => {
  prepared();
  const run = async () => ({
    stdout: JSON.stringify({ is_error: true, result: "rate limited" }),
  });

  const { failed } = await execRun({
    dir,
    models: [OPUS.id],
    options: { run },
  });

  assert.match(failed[0].error, /rate limited/);
});

void test("the codex call gets a home with only the auth link, none of the caller's own variables, and reads the reply file back", async (t) => {
  prepared();
  process.env.EXAMPLE_TOKEN = "made-up";
  t.after(() => delete process.env.EXAMPLE_TOKEN);
  /** @type {(string | undefined)[]} */
  const homes = [];
  /** @type {SpawnRunner} */
  const run = async (call) => {
    assert.equal(call.env.EXAMPLE_TOKEN, undefined);
    assert.equal(call.env.PATH, process.env.PATH);
    homes.push(call.env.CODEX_HOME);
    const out = call.args[call.args.indexOf("--output-last-message") + 1];
    writeFile(out, '{"skills":[]}');
    return { stdout: "" };
  };

  const { failed } = await execRun({
    dir,
    models: [CODEX.id],
    options: { run },
  });

  assert.deepEqual(failed, []);
  assert.equal(homes[0].includes("codex-home"), true);
  assert.equal(exists(homes[0]), false);
});

void test("a missing codex CLI is reported once, leaves its requests pending and spares the other models", async () => {
  writeRun({
    dir,
    cases: [caseOf("pages", ["dms-pages"]), caseOf("tables", ["dms-pages"])],
    skills: [skillOf("dms-pages")],
    models: [OPUS, CODEX],
    options: { modes: ["trigger"] },
  });
  /** @type {SpawnCall[]} */
  const calls = [];
  const claude = fakeRun(calls);
  /** @type {SpawnRunner} */
  const run = (call) => {
    calls.push(call);
    return call.command === "claude" ? claude(call) : spawnRun(call);
  };

  const { failed, missing } = await execRun({
    dir,
    options: {
      run,
      jobs: 1,
      bins: { claude: "claude", codex: join(dir, "no-codex") },
    },
  });

  assert.deepEqual(failed, []);
  assert.deepEqual(missing, ["codex"]);
  assert.equal(calls.filter((call) => call.command !== "claude").length, 1);
  assert.ok(exists(join(dir, OPUS.id, "trigger", "tables.1.answer.txt")));
  for (const file of [
    "trigger/pages.1.error.txt",
    "trigger/tables.1.error.txt",
    "executor.json",
  ])
    assert.equal(exists(join(dir, CODEX.id, file)), false, file);
});

void test("an executor.json written by hand keeps its well-typed fields and drops the others", () => {
  prepared();
  writeFile(
    join(dir, OPUS.id, "executor.json"),
    JSON.stringify({
      executor: "amp",
      requestedModel: "claude-opus-5-5",
      effort: 3,
      observedModels: "claude-opus-5-5",
      cli: ["amp"],
      sanitization: ["no-settings", 4],
    }),
  );
  writeFile(
    join(dir, SONNET.id, "executor.json"),
    JSON.stringify({ observedModels: ["claude-sonnet-5-5", 7], cli: "amp" }),
  );

  const records = readExecutorRecords(dir, [OPUS, SONNET, CODEX]);

  assert.deepEqual(records.get(OPUS.id), {
    executor: "amp",
    requestedModel: "claude-opus-5-5",
    sanitization: ["no-settings"],
  });
  assert.deepEqual(records.get(SONNET.id), {
    observedModels: ["claude-sonnet-5-5"],
    cli: "amp",
  });
  assert.deepEqual(records.get(CODEX.id), {});
});

void test("an executor.json that is not an object reads as no record", () => {
  prepared();
  writeFile(join(dir, OPUS.id, "executor.json"), '["amp"]');
  writeFile(join(dir, SONNET.id, "executor.json"), "not json");

  const records = readExecutorRecords(dir, [OPUS, SONNET]);

  assert.deepEqual(
    records,
    new Map([
      [OPUS.id, {}],
      [SONNET.id, {}],
    ]),
  );
});

void test("a run resumed over a hand-written executor.json keeps the observed models that are texts", async () => {
  prepared();
  writeFile(
    join(dir, OPUS.id, "executor.json"),
    JSON.stringify({ observedModels: "claude-opus-5-5" }),
  );
  /** @type {SpawnCall[]} */
  const calls = [];

  await execRun({
    dir,
    models: [OPUS.id],
    options: { run: fakeRun(calls) },
  });

  assert.deepEqual(
    readJson(join(dir, OPUS.id, "executor.json")).observedModels,
    ["claude-opus-5-5"],
  );
});

void test("a model with nothing to answer still gets its record (a write into its missing folder fails)", async () => {
  writeRun({
    dir,
    cases: [caseOf("pages", ["dms-pages"])],
    skills: [skillOf("dms-pages")],
    models: [OPUS],
    options: { modes: ["answers"] },
  });

  const result = await execRun({
    dir,
    options: { run: fakeRun([]), bins: { claude: "true" } },
  });

  assert.equal(result.executed, 0);
  assert.equal(
    readExecutorRecords(dir, [OPUS]).get(OPUS.id)?.executor,
    "claude",
  );
});

void test("a codex model cache that cannot be read leaves the answers and removes the temporary home (a throw during cleanup fails)", async () => {
  prepared();
  /** @type {string[]} */
  const homes = [];
  /** @type {SpawnRunner} */
  const run = async ({ args, env }) => {
    writeFile(args[args.indexOf("--output-last-message") + 1], "{}");
    writeFile(join(String(env.CODEX_HOME), "models_cache.json"), '{"mod');
    homes.push(String(env.CODEX_HOME));
    return { stdout: "" };
  };

  const result = await execRun({
    dir,
    models: [CODEX.id],
    options: { run, bins: { codex: "true" } },
  });

  assert.equal(result.executed, 1);
  assert.equal(homes.length, 1);
  assert.equal(exists(homes[0]), false);
});
