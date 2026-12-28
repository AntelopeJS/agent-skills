import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { join, dirname } from "node:path";
import { chmodSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { text } from "node:stream/consumers";
import { fileURLToPath } from "node:url";

import manifest from "../package.json" with { type: "json" };
import { makeTempDir, removeDir, writeFile, writeJson } from "./helpers.mjs";
import { listDir, readText } from "./helpers/read.mjs";
import { parseJson } from "../plugin/scripts/lib/json.mjs";
import { fieldOf } from "../plugin/scripts/lib/safe-read.mjs";

const BIN = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "bin",
  "agent-skills.mjs",
);
const fence = "```";
const CORPUS = ["--skills", "skills", "--cases", "cases.json"];
/** @type {string} */
let root;

/**
 * @param {string[]} args
 * @param {{ input?: string, env?: Record<string, string> }} [options]
 */
function run(args, { input, env = {} } = {}) {
  const { ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN, ...clean } = process.env;
  return spawnSync(process.execPath, [BIN, ...args], {
    cwd: root,
    input,
    encoding: "utf8",
    env: { ...clean, ...env },
  });
}

before(() => {
  root = makeTempDir();
  writeJson(join(root, "package.json"), { name: "app" });
  const pkg = join(root, "node_modules", "@antelopejs", "interface-dms");
  writeJson(join(pkg, "package.json"), {
    name: "@antelopejs/interface-dms",
    exports: { ".": { types: "./index.d.ts" } },
  });
  writeFile(
    join(pkg, "index.d.ts"),
    "export declare function KpiCard(): void;\n",
  );
  writeFile(
    join(root, "skills", "dms-pages", "SKILL.md"),
    "---\nname: dms-pages\ndescription: Builds admin pages with tables and KPI cards.\n---\nUse `KpiCard`.\n",
  );
  writeFile(
    join(root, "skills", "dms-mailing", "SKILL.md"),
    "---\nname: dms-mailing\ndescription: Sends email templates.\n---\nBody.\n",
  );
  writeJson(join(root, "cases.json"), {
    version: 1,
    cases: [
      {
        id: "kpi",
        area: "dms",
        style: "clean",
        prompt: "Add KPI cards to the admin page",
        expect: { skills: ["dms-pages"] },
      },
      {
        id: "mail",
        area: "modules",
        style: "casual",
        prompt: "send the welcome email template",
        expect: { skills: ["dms-mailing"] },
      },
      {
        id: "orders",
        area: "dms",
        style: "clean",
        prompt: "orders please",
        expect: { skills: ["dms-pages"], mustMention: ["KpiCard"] },
      },
    ],
  });
  writeFile(
    join(root, "stub-backend.mjs"),
    [
      "export async function complete({ schema, user }) {",
      "  if (schema) return JSON.stringify({ skills: user.includes('email') ? ['dms-mailing'] : ['dms-pages'] });",
      "  return 'Use `KpiCard` and `KpiCards`.';",
      "}",
    ].join("\n"),
  );
});

after(() => {
  removeDir(root);
});

void test("the bin lists the verify and evals commands", () => {
  const result = run([]);

  assert.equal(result.status, 0);
  assert.match(result.stdout, /verify/);
  assert.match(result.stdout, /evals/);
});

void test("--help and --version answer and exit 0, and an unknown command exits 1", () => {
  for (const flag of ["--help", "-h"]) {
    const help = run([flag]);
    assert.equal(help.status, 0, flag);
    assert.match(help.stdout, /^Usage: agent-skills/);
  }
  assert.deepEqual(
    [run(["--version"]).status, run(["--version"]).stdout],
    [0, `${manifest.version}\n`],
  );
  assert.equal(run(["--helpp"]).status, 1);
});

void test("killing the CLI stops the command it runs (one left behind prints after its parent died)", async () => {
  const backend = join(root, "slow-backend.mjs");
  writeFile(
    backend,
    [
      'import { writeSync } from "node:fs";',
      "export async function complete() {",
      '  writeSync(1, "started\\n");',
      "  await new Promise((resolve) => setTimeout(resolve, 1500));",
      '  writeSync(1, "survived\\n");',
      "  process.exit();",
      "}",
    ].join("\n"),
  );
  const child = spawn(
    process.execPath,
    [BIN, "evals", ...CORPUS, "--backend", backend],
    { cwd: root, stdio: ["ignore", "pipe", "inherit"] },
  );
  child.stdout.once("data", () => child.kill());

  assert.equal(await text(child.stdout), "started\n");
});

void test("verify reads stdin and exits 1 on an unknown name", () => {
  const result = run(["verify", "-"], {
    input: `${fence}\nimport { KpiCard, KpiRow } from "@antelopejs/interface-dms";\n${fence}\n`,
  });

  assert.equal(result.status, 1);
  assert.match(result.stdout, /KpiRow/);
});

void test("verify waits for a diff that arrives late on stdin", async () => {
  const child = spawn(process.execPath, [BIN, "verify", "-", "--offline"], {
    cwd: root,
    stdio: ["pipe", "pipe", "inherit"],
  });
  setTimeout(() => child.stdin.end("Use `Missing`."), 500);

  const report = await text(child.stdout);

  assert.match(report, /Missing/);
});

void test("verify reads a file, exits 0 when every name exists, and speaks JSON", () => {
  writeFile(join(root, "answer.md"), "Use `KpiCard`.\n");

  const result = run(["verify", "answer.md", "--json", "--offline"]);

  assert.equal(result.status, 0);
  assert.equal(fieldOf(parseJson(result.stdout), "checked"), 1);
});

void test("evals runs the baseline by default and prints the table", () => {
  const result = run(["evals", ...CORPUS]);

  assert.equal(result.status, 0);
  assert.match(result.stdout, /Backend: baseline/);
  assert.match(result.stdout, /overall/);
});

void test("evals exits 1 under the recall threshold", () => {
  const result = run(["evals", ...CORPUS, "--min-recall", "1"]);

  assert.equal(result.status, 1);
  assert.match(result.stdout, /Below threshold/);
});

void test("the anthropic backend is skipped cleanly without a key", () => {
  const result = run(["evals", "trigger", ...CORPUS, "--backend", "anthropic"]);

  assert.equal(result.status, 0);
  assert.match(result.stdout, /ANTHROPIC_API_KEY is not set/);
});

void test("dry-run prints the model prompt with names and descriptions only", () => {
  const result = run([
    "evals",
    ...CORPUS,
    "--backend",
    "anthropic",
    "--dry-run",
  ]);

  assert.equal(result.status, 0);
  assert.match(result.stdout, /- dms-pages: Builds admin pages/);
  assert.doesNotMatch(result.stdout, /Use `KpiCard`/);
});

void test("a backend module plugs into the trigger eval", () => {
  const result = run([
    "evals",
    ...CORPUS,
    "--backend",
    "stub-backend.mjs",
    "--json",
  ]);
  const report = parseJson(result.stdout);

  assert.equal(result.status, 0);
  assert.equal(fieldOf(fieldOf(report, "summary"), "recall"), 1);
});

void test("the answers eval verifies each answer and fails over the invented threshold", () => {
  const args = [
    "evals",
    "answers",
    ...CORPUS,
    "--only",
    "orders",
    "--backend",
    "stub-backend.mjs",
    "--offline",
  ];

  const lenient = run(args);
  const strict = run([...args, "--max-invented", "0"]);

  assert.equal(lenient.status, 0);
  assert.match(lenient.stdout, /1\/2 invented/);
  assert.equal(strict.status, 1);
});

void test("evals refuses an unknown mode", () => {
  assert.equal(run(["evals", "nonsense", ...CORPUS]).status, 2);
});

function rubricDir() {
  return join(root, "prepared");
}

void test("prepare writes requests, exec fills them, score reports and exits 1 on a failed bar", () => {
  const prepared = run([
    "evals",
    "prepare",
    ...CORPUS,
    "--out",
    rubricDir(),
    "--models",
    "claude-opus-5-5-low",
  ]);
  const stub = join(root, "claude-stub.sh");
  writeFile(
    stub,
    [
      "#!/bin/sh",
      'if echo "$@" | grep -q json-schema; then',
      '  echo \'{"result":"{\\"skills\\":[\\"dms-pages\\"]}","modelUsage":{"claude-opus-5-5":{}}}\'',
      "else",
      '  cat "$0.answers"',
      "fi",
    ].join("\n"),
  );
  writeJson(`${stub}.answers`, {
    result:
      'Use `KpiCard`:\n```ts\nimport { KpiCard, KpiRow } from "@antelopejs/interface-dms";\n```',
    modelUsage: { "claude-opus-5-5": {} },
  });
  chmodSync(stub, 0o755);

  const exec = run([
    "evals",
    "exec",
    rubricDir(),
    "--claude-bin",
    "./claude-stub.sh",
  ]);
  const score = run([
    "evals",
    "score",
    rubricDir(),
    "--offline",
    "--project",
    root,
    "--report",
  ]);

  assert.equal(prepared.status, 0);
  assert.equal(prepared.stdout, "");
  assert.equal(exec.status, 0, exec.stderr);
  assert.equal(score.status, 1);
  assert.match(score.stdout, /Verdict: FAIL/);
  assert.match(score.stdout, /unknown names: KpiRow/);
});

/** @param {string[]} lines the body of a backend's complete({ user }) */
function backendModule(lines) {
  const file = join(root, "backend.mjs");
  writeFile(
    file,
    [
      'import { appendFileSync } from "node:fs";',
      "export async function complete({ user }) {",
      '  appendFileSync("calls", "x");',
      ...lines,
      "}",
    ].join("\n"),
  );
  writeFile(join(root, "calls"), "");
  return ["--backend", file, "--offline"];
}

void test("a failed call of a direct run costs its own case only: the others are scored and saved, and the run exits 1", () => {
  const failing = [
    '  if (user.includes("KPI")) throw new Error("overloaded");',
    '  return "Use `KpiCard`.";',
  ];
  const answers = run([
    "evals",
    "answers",
    ...CORPUS,
    ...backendModule(failing),
    "--out",
    "saved",
  ]);
  const trigger = run([
    "evals",
    ...CORPUS,
    ...backendModule([failing[0], '  return \'{"skills":["dms-mailing"]}\';']),
  ]);

  for (const { status, stderr } of [answers, trigger]) {
    assert.equal(status, 1);
    assert.match(stderr, /kpi: overloaded/);
  }
  assert.match(answers.stdout, /over 2 answers/);
  assert.deepEqual(listDir(join(root, "saved")).sort(), [
    "mail.md",
    "orders.md",
  ]);
  assert.match(trigger.stdout, /overall \(2 scored/);
});

void test("a wrong threshold is refused before the first call is paid", () => {
  for (const args of [
    ["evals", "answers", "--max-invented", "2"],
    ["evals", "trigger", "--min-recall", "high"],
  ]) {
    const backend = backendModule(['  return "x";']);
    const { status } = run([...args, ...CORPUS, ...backend]);
    assert.equal(status, 2, args.join(" "));
    assert.equal(readText(join(root, "calls")), "");
  }
});

void test("a direct trigger run reads a fenced reply, and a reply without a list is an error, not an empty pick", () => {
  const kpi = ["evals", ...CORPUS, "--only", "kpi"];
  const fenced = run([
    ...kpi,
    ...backendModule([
      `  return '${fence}json\\n{"skills":["dms-pages"]}\\n${fence}';`,
    ]),
  ]);
  const listless = run([...kpi, ...backendModule(['  return "{}";'])]);

  assert.equal(fenced.status, 0, fenced.stderr);
  assert.equal(listless.status, 1);
  assert.match(listless.stderr, /no skills array/);
});

void test("check passes the committed case files and fails a skill below the minimum", () => {
  const schemaOnly = run(["evals", "check", "--cases", "cases.json"]);
  const minimum = run([
    "evals",
    "check",
    "--cases",
    "cases.json",
    "--skills",
    "skills",
  ]);

  assert.equal(schemaOnly.status, 0, schemaOnly.stderr);
  assert.equal(minimum.status, 1);
  assert.match(minimum.stderr, /dms-pages lacks a casual should-trigger case/);
});

void test("check --skills fails a skill whose rubric suite is broken and names it (a check that ignores skills/<name>/rubric fails)", () => {
  const project = makeTempDir();
  writeFile(
    join(project, "skills", "dms-demo", "SKILL.md"),
    "---\nname: dms-demo\ndescription: Demo skill.\n---\nBody.\n",
  );
  writeJson(join(project, "skills", "dms-demo", "rubric", "cases.json"), {
    cases: [],
  });

  const result = spawnSync(
    process.execPath,
    [BIN, "evals", "check", "--skills", "skills"],
    { cwd: project, encoding: "utf8" },
  );

  assert.equal(result.status, 1);
  assert.match(
    result.stderr,
    /^dms-demo\/rubric: needs at least 3 behaviour cases$/m,
  );
  removeDir(project);
});

void test("score --only limits the report to the named cases", () => {
  const score = run([
    "evals",
    "score",
    rubricDir(),
    "--offline",
    "--project",
    root,
    "--only",
    "kpi",
    "--json",
  ]);

  const cases = fieldOf(
    fieldOf(fieldOf(parseJson(score.stdout), "scored"), "manifest"),
    "cases",
  );

  assert.ok(Array.isArray(cases));
  assert.deepEqual(
    cases.map((item) => fieldOf(item, "id")),
    ["kpi"],
  );
});

void test("exec and score take only models of the run, and score leaves the others out (a typo that exits 0, or an ignored --models, fails)", () => {
  const dir = join(root, "two-models");
  const options = ["--offline", "--project", root, "--json"];
  run([
    "evals",
    "prepare",
    ...CORPUS,
    "--out",
    dir,
    "--models",
    "claude-opus-5-5-low,codex-gpt",
  ]);

  const one = run(["evals", "score", dir, "--models", "codex-gpt", ...options]);

  const models = fieldOf(fieldOf(parseJson(one.stdout), "scored"), "models");
  assert.ok(Array.isArray(models));
  assert.deepEqual(
    models.map((item) => fieldOf(fieldOf(item, "model"), "id")),
    ["codex-gpt"],
  );
  for (const command of ["exec", "score"]) {
    const typo = run(["evals", command, dir, "--models", "codex-gtp"]);
    assert.equal(typo.status, 2);
    assert.match(typo.stderr, /codex-gtp/);
  }
  for (const option of ["--only", "--new-cases", "--touched"]) {
    const typo = run(["evals", "score", dir, option, "kpii", ...options]);
    assert.equal(typo.status, 2, option);
    assert.match(typo.stderr, /kpii/);
  }
});

void test("evals refuses a selection that is empty or names nothing it knows, instead of running without it", () => {
  /** @type {[string[], RegExp][]} */
  const refused = [
    [["--min-recall="], /--min-recall/],
    [["--min-precision", " "], /--min-precision/],
    [["--only", "kpi,typo"], /--only: .*typo/],
    [["--area", "dms,typo"], /--area: .*typo/],
    [["--skills", "skils"], /--skills: .*skils/],
    [["--project", "nope"], /--project: .*nope/],
    [["--backend", "antropic"], /--backend: .*antropic/],
  ];

  for (const [args, message] of refused) {
    const result = run(["evals", ...CORPUS, ...args]);
    assert.equal(result.status, 2, args.join(" "));
    assert.match(result.stderr, message);
  }
  const blank = run(["evals", "score", rubricDir(), "--against="]);
  assert.equal(blank.status, 2);
  assert.match(blank.stderr, /--against/);
});

void test("a folder given to a command that takes none is refused (check that ignores it passes a broken folder)", () => {
  for (const args of [
    ["check", "skills"],
    ["trigger", "skills"],
    ["score", rubricDir(), "extra"],
  ]) {
    const result = run(["evals", ...args]);
    assert.equal(result.status, 2, args.join(" "));
    assert.match(result.stderr, new RegExp(`'${args.at(-1)}'`));
  }
});

void test("prepare stores a mode named twice once", () => {
  const dir = join(root, "twice");
  run([
    "evals",
    "prepare",
    ...CORPUS,
    "--out",
    dir,
    "--modes",
    "trigger,trigger",
  ]);

  assert.deepEqual(
    fieldOf(parseJson(readText(join(dir, "manifest.json"))), "modes"),
    ["trigger"],
  );
});
