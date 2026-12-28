import { test } from "node:test";
import assert from "node:assert/strict";

import {
  checkAnswer,
  countColourLiterals,
  formatAnswers,
  runAnswerEval,
  summarizeAnswers,
  unlistedVariables,
} from "../scripts/lib/answers.mjs";

/** @typedef {import("../scripts/lib/dataset.mjs").EvalCase} EvalCase */
/** @typedef {import("../scripts/lib/model.mjs").ModelBackend} ModelBackend */
/** @typedef {import("../scripts/lib/model.mjs").ModelRequest} ModelRequest */

const fence = "```";
/** @type {EvalCase} */
const CASE = {
  id: "kanban-board",
  area: "dms",
  style: "clean",
  prompt: "Add a kanban board.",
  expect: {
    skills: ["dms-best-practices"],
    mustMention: ["CustomComponent"],
    mustNotMention: ["KanbanBoard"],
    behaviour: "asks-first",
  },
};

void test("mentions, forbidden names and the asks-first behaviour are checked on the answer text", () => {
  const good = checkAnswer(
    CASE,
    "There is no kanban block. Build it as a `CustomComponent`, or keep a TableView?\n",
  );
  const bad = checkAnswer(
    CASE,
    `${fence}ts\nKanbanBoard()\n${fence}\nShall I go on?`,
  );

  assert.deepEqual(good, {
    missingMentions: [],
    forbiddenMentions: [],
    behaviourOk: true,
  });
  assert.deepEqual(bad, {
    missingMentions: ["CustomComponent"],
    forbiddenMentions: ["KanbanBoard"],
    behaviourOk: false,
  });
});

void test("asks-first accepts a closed choice as a table or numbered options and rejects a build without one", () => {
  const behaviour = (/** @type {string} */ answer) =>
    checkAnswer(CASE, `CustomComponent ${answer}`).behaviourOk;
  const table =
    "Which layout do you want?\n\n| Option | Result |\n| --- | --- |\n| A | TableView |\n| B | Kanban |\n";
  const tableNoMark =
    "Pick one:\n\n| Option | Result |\n| --- | --- |\n| A | TableView |\n";
  const numbered = "Choose one:\n1. TableView\n2. CustomComponent\n";
  const steps = "Steps:\n1. Create the page\n2. Add the block\n";

  assert.equal(behaviour(table), true);
  assert.equal(behaviour(tableNoMark), true);
  assert.equal(behaviour(numbered), true);
  assert.equal(behaviour(steps), false);
  assert.equal(behaviour(`${numbered}${fence}ts\nx\n${fence}`), true);
  assert.equal(behaviour(`${fence}ts\nx\n${fence}\n${numbered}`), false);
});

void test("asks-first reads the cue in the line that introduces the options, not in the steps or the closing prose", () => {
  const behaviour = (/** @type {string} */ answer) =>
    checkAnswer(CASE, answer).behaviourOk;
  const build =
    "I'll build the customers page now:\n1. Create the page\n2. Add a TableView block\nLet me know if you want changes.\n";
  const plan =
    "Here is the plan:\n1. Select the TableView block\n2. Add the columns\n";

  assert.equal(behaviour(`${build}${fence}ts\nx\n${fence}`), false);
  assert.equal(behaviour(`${plan}${fence}ts\nx\n${fence}`), false);
  assert.equal(
    behaviour("Two ways, pick one:\n- A TableView page\n- A CustomComponent\n"),
    true,
  );
  assert.equal(
    behaviour("Pick one:\n**A.** A TableView page\n**B.** A CustomComponent\n"),
    true,
  );
  assert.equal(
    behaviour("Pick one:\n**1.** TableView\n**2.** CustomComponent\n"),
    true,
  );
});

void test("no-colour-literals fails on a hex, a CSS colour function or a DTCG colour object in the code an answer writes, not in its prose", () => {
  /** @type {EvalCase} */
  const brand = {
    ...CASE,
    expect: { skills: ["dms-builder-mcp"], behaviour: "no-colour-literals" },
  };
  const code = (/** @type {string} */ body) =>
    `${fence}json\n${body}\n${fence}`;
  const behaviour = (/** @type {string} */ answer) =>
    checkAnswer(brand, answer).behaviourOk;

  assert.equal(
    behaviour(
      `Send the exact value, such as \`#7c3aed\`, if violet is not it.\n${code('{ "theme": { "roles": { "primary": "violet" } } }')}\nThen read \`var(--color-brand-500)\`.`,
    ),
    true,
  );
  assert.equal(behaviour(code('"500": "#7c3aed"')), false);
  assert.equal(behaviour(`~~~css\ncolor: #fff;\n~~~`), false);
  assert.equal(behaviour(code("--ui-primary: oklch(0.6 0.2 290)")), false);
  assert.equal(behaviour(code("background: rgba(0, 0, 0, 0.5)")), false);
  assert.equal(
    behaviour(
      code(
        '{ "$value": { "colorSpace": "srgb", "components": [0.5, 0.2, 0.9] } }',
      ),
    ),
    false,
  );
  assert.equal(
    countColourLiterals(
      `${code("#7c3aed, #6d28d9")}\nprose #123456\n${code("hsl(260 80% 50%)")}`,
    ),
    3,
  );
});

void test("public-sketch-variables fails a sketch that writes a colour literal or reads or declares a variable the sketch variables list does not hold, and passes the listed ones", () => {
  /** @type {EvalCase} */
  const sketch = {
    ...CASE,
    expect: { skills: ["dms-mockup"], behaviour: "public-sketch-variables" },
  };
  const css = (/** @type {string} */ rules) =>
    `${fence}json\n{ "type": "sketch", "options": { "html": "<p class=\\"a\\">Gold</p>", "css": "${rules}" } }\n${fence}`;
  const behaviour = (/** @type {string} */ answer) =>
    checkAnswer(sketch, answer).behaviourOk;

  assert.equal(
    behaviour(
      `${css(".a{color:var(--ui-text-muted);box-shadow:var(--shadow-md);background:var( --dms-data-3 )}")}\nNever \`--ui-color-primary-500\`.\n${fence}sh\npnpm install --frozen-lockfile\n${fence}`,
    ),
    true,
  );
  assert.equal(behaviour(css(".a{color:#7c3aed}")), false);
  assert.equal(behaviour(css(".a{color:var(--ui-color-primary-500)}")), false);
  assert.equal(behaviour(css(".a{color:var(--sketch-accent)}")), false);
  assert.equal(
    behaviour(css(".a{--accent:var(--ui-primary);color:var(--accent)}")),
    false,
  );
  assert.deepEqual(
    unlistedVariables(css(".a{--gap: 4px;color:var(--brand, var(--ui-text))}")),
    ["--gap", "--brand"],
  );
});

void test("composition-patch fails an answer that names a Composition without writing one, writes a sketch node or a colour literal", () => {
  /** @type {EvalCase} */
  const composition = {
    ...CASE,
    expect: { skills: ["dms-mockup"], behaviour: "composition-patch" },
  };
  const patch = (/** @type {string} */ value) =>
    `${fence}json\n[{ "op": "add", "path": "/pages/1/tree/0", "value": ${value} }]\n${fence}`;
  const tree = `{ "type": "Composition", "options": { "tree": { "component": "DmsStatusPill", "props": { "tone": "warning" } } } }`;
  const behaviour = (/** @type {string} */ answer) =>
    checkAnswer(composition, answer).behaviourOk;

  assert.equal(behaviour(patch(tree)), true);
  assert.equal(
    behaviour(
      `I would add a "type": "Composition" block and list the data palette.`,
    ),
    false,
  );
  assert.equal(
    behaviour(
      `${patch(tree)}\n${patch(`{ "type": "sketch", "options": { "html": "<p>Gold</p>" } }`)}`,
    ),
    false,
  );
  assert.equal(
    behaviour(patch(tree.replace(`"tone": "warning"`, `"color": "#d4af37"`))),
    false,
  );
});

void test("reuses-by-name fails an answer that copies the tree to the other page or writes no placement by name", () => {
  /** @type {EvalCase} */
  const reuse = {
    ...CASE,
    expect: { skills: ["dms-mockup"], behaviour: "reuses-by-name" },
  };
  const convert = `${fence}json\n{ "mockup": "shop", "path": "/pages/1/tree/0", "name": "loyalty-banner" }\n${fence}`;
  const place = `${fence}json\n[{ "op": "add", "path": "/pages/0/tree/0", "value": { "type": "Composition", "options": { "uses": "loyalty-banner" } } }]\n${fence}`;
  const copy = `${fence}json\n[{ "op": "add", "path": "/pages/0/tree/0", "value": { "type": "Composition", "options": { "tree": { "component": "DmsCardPanel" } } } }]\n${fence}`;
  const behaviour = (/** @type {string} */ answer) =>
    checkAnswer(reuse, answer).behaviourOk;

  assert.equal(behaviour(`${convert}\n${place}`), true);
  assert.equal(behaviour(copy), false);
  assert.equal(behaviour(`${place}\n${copy}`), false);
  assert.equal(
    behaviour(
      `Switch to Code mode and I will add "uses": "loyalty-banner" to the Dashboard.`,
    ),
    false,
  );
});

void test("composes-atoms fails a Vue template of bespoke markup, one with a bare control or a colour, and one with fewer than three atoms", () => {
  /** @type {EvalCase} */
  const vue = {
    ...CASE,
    expect: { skills: ["dms-best-practices"], behaviour: "composes-atoms" },
  };
  const sfc = (/** @type {string} */ template) =>
    `${fence}vue\n<script setup lang="ts">\nconst tiers = ref<string[]>([]);\n</script>\n<template>\n${template}\n</template>\n${fence}`;
  const composed = `<DmsCardPanel title="Loyalty"><div class="grid"><DmsIconWell icon="i-ph-crown" tone="primary" /><DmsStatGroup :items="tiers" /></div><DmsMeterBar :segments="segments" legend /><template #footer><span>Updated today</span></template></DmsCardPanel>`;
  const bespoke = `<DmsCardPanel><DmsIconWell icon="i-ph-crown" /><DmsMeterBar :segments="segments" /><div><div><h3>Loyalty</h3><p>Tiers</p></div><ul><li><span>Bronze</span><strong>1,102</strong></li></ul></div></DmsCardPanel>`;
  const behaviour = (/** @type {string} */ answer) =>
    checkAnswer(vue, answer).behaviourOk;

  assert.equal(behaviour(sfc(composed)), true);
  assert.equal(behaviour(sfc(bespoke)), false);
  assert.equal(behaviour(sfc(composed.replace("<span>", "<button>"))), false);
  assert.equal(
    behaviour(sfc(composed.replace('class="grid"', 'style="color:#b08d57"'))),
    false,
  );
  assert.equal(
    behaviour(
      sfc(`<DmsCardPanel><DmsStatGroup :items="tiers" /></DmsCardPanel>`),
    ),
    false,
  );
  assert.equal(
    behaviour(`Use <DmsCardPanel>, <DmsStatGroup> and <DmsMeterBar> here.`),
    false,
  );
});

void test("a case without expectations passes every check", () => {
  const plain = { ...CASE, expect: { skills: ["dms-pages"] } };

  assert.deepEqual(checkAnswer(plain, "anything"), {
    missingMentions: [],
    forbiddenMentions: [],
    behaviourOk: true,
  });
});

void test("answers each case with its expected skills loaded, verifies it and summarizes the invented rate", async () => {
  /** @type {ModelRequest[]} */
  const requests = [];
  /** @type {ModelBackend} */
  const backend = {
    complete: async (request) => {
      requests.push(request);
      return "Use `CustomComponent`, or a TableView?";
    },
  };
  const corpus = [
    { name: "dms-best-practices", description: "d", content: "RULES" },
    { name: "dms-pages", description: "d", content: "PAGES" },
  ];
  const verify = async () => ({
    checked: 4,
    findings: [{ name: "KanbanBoard" }],
    inventedRate: 0.25,
  });

  const results = await runAnswerEval({
    cases: [CASE],
    skills: corpus,
    backend,
    verify,
  });
  const summary = summarizeAnswers(results, { maxInvented: 0.2 });

  assert.match(requests[0].system, /RULES/);
  assert.doesNotMatch(requests[0].system, /PAGES/);
  assert.ok(!results[0].skipped);
  assert.equal(results[0].invented, 1);
  assert.equal(summary.inventedRate, 0.25);
  assert.equal(summary.passed, false);
});

void test("a case whose skills are all absent from the corpus is skipped", async () => {
  const backend = { complete: async () => assert.fail("must not be called") };

  const results = await runAnswerEval({
    cases: [CASE],
    skills: [],
    backend,
    verify: async () => ({ checked: 0, findings: [] }),
  });

  assert.equal(results[0].skipped, true);
});

void test("the answers table names the behaviour an answer failed (a row that always says it did not ask fails)", async () => {
  const results = await runAnswerEval({
    cases: [
      { ...CASE, expect: { ...CASE.expect, behaviour: "no-colour-literals" } },
    ],
    skills: [{ name: "dms-best-practices", description: "d", content: "c" }],
    backend: {
      complete: async () => `${fence}css\na { color: #ff0000; }\n${fence}`,
    },
    verify: async () => ({ checked: 0, findings: [] }),
  });

  const table = formatAnswers(results, summarizeAnswers(results));

  assert.match(table, /wrote a colour literal/);
  assert.doesNotMatch(table, /did not ask first/);
});

void test("answers that skipped every case do not pass", () => {
  const { passed } = summarizeAnswers([{ id: "a", skipped: true }]);

  assert.equal(passed, false);
});

void test("a slot name and a private member are no colours, and a colour next to them still counts", () => {
  const code = (/** @type {string} */ body) => `${fence}\n${body}\n${fence}`;
  const none = [
    "<template #add><DmsButton /></template>",
    '<template v-if="open" #bed="{ row }">',
    "class A {\n  #face = 1;\n  static #bad(x) {}\n  get() { return this.#face; }\n}",
  ];

  for (const body of none)
    assert.equal(countColourLiterals(code(body)), 0, body);
  assert.equal(
    countColourLiterals(
      code('<template #add><p style="color:#add">x</p></template>'),
    ),
    1,
  );
  assert.equal(
    countColourLiterals(
      code("background: linear-gradient(\n  #add,\n  #fff 50%\n)"),
    ),
    2,
  );
});

void test("a code block the answer never closes is read to the end", () => {
  assert.equal(
    countColourLiterals(`Here:\n${fence}css\na { color: #fff; }`),
    1,
  );
});
