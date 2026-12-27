import { test } from "node:test";
import assert from "node:assert/strict";

import { extractApiReferences } from "../scripts/lib/identifiers.mjs";
import { compareText } from "../plugin/scripts/lib/values.mjs";

const fence = "```";

/**
 * @param {string} text
 * @returns {[string, string[]][]}
 */
function importsOf(text) {
  return extractApiReferences(text).imports.map(({ specifier, names }) => [
    specifier,
    names.map((n) => n.imported),
  ]);
}

/**
 * @param {string} text
 * @returns {string[]}
 */
function referencesOf(text) {
  return extractApiReferences(text).references.map((r) => r.name);
}

void test("reads named, aliased, type and multi-line imports from code fences", () => {
  const answer = [
    "Use the table view:",
    `${fence}ts`,
    'import { TableView, KpiCard as Kpi, type PageOptions } from "@antelopejs/interface-dms/base";',
    "import {",
    "  RegisterPage,",
    "  PageController,",
    '} from "@antelopejs/interface-dms";',
    fence,
  ].join("\n");

  assert.deepEqual(importsOf(answer), [
    ["@antelopejs/interface-dms/base", ["TableView", "KpiCard", "PageOptions"]],
    ["@antelopejs/interface-dms", ["RegisterPage", "PageController"]],
  ]);
});

void test("reads require destructuring, re-exports and side-effect imports", () => {
  const code = [
    fence,
    'const { DatabaseService } = require("@antelopejs/core");',
    'export { SendTemplate } from "@antelopejs/interface-dms-mailing";',
    'import "@antelopejs/interface-dms-media/register";',
    fence,
  ].join("\n");

  assert.deepEqual(importsOf(code), [
    ["@antelopejs/core", ["DatabaseService"]],
    ["@antelopejs/interface-dms-mailing", ["SendTemplate"]],
    ["@antelopejs/interface-dms-media/register", []],
  ]);
});

void test("default and namespace imports bind names without checking them", () => {
  const { imports } = extractApiReferences(
    `${fence}\nimport Mailer, * as Media from "x";\n${fence}`,
  );

  assert.deepEqual(imports[0].names, []);
  assert.deepEqual(imports[0].bound, ["Mailer", "Media"]);
});

void test("collects API-shaped references from inline code and code, minus locals, imports and globals", () => {
  const answer = [
    "Call `DatabaseService.find()` or decorate with `@RegisterPage`; set `DMS_AI=1` and read `orders`.",
    `${fence}ts`,
    'import { TableView } from "@antelopejs/interface-dms/base";',
    "class OrdersPage {}",
    "@Controller('/orders')",
    "export class Orders extends OrdersPage {",
    "  table = TableView.fromSource(new Promise(() => {}));",
    "  kpi = KpiCard({ label: 'Revenue' });",
    "}",
    fence,
  ].join("\n");

  assert.deepEqual(referencesOf(answer).sort(compareText), [
    "Controller",
    "DatabaseService",
    "KpiCard",
    "RegisterPage",
  ]);
});

void test("a diff contributes only its added lines and only its imports", () => {
  const diff = [
    "diff --git a/src/page.ts b/src/page.ts",
    "--- a/src/page.ts",
    "+++ b/src/page.ts",
    "@@ -1,3 +1,4 @@",
    '-import { Old } from "@antelopejs/interface-dms";',
    '+import { KpiCard } from "@antelopejs/interface-dms/base";',
    "+const card = LocalHelper();",
  ].join("\n");

  const result = extractApiReferences(diff);

  assert.equal(result.mode, "diff");
  assert.deepEqual(importsOf(diff), [
    ["@antelopejs/interface-dms/base", ["KpiCard"]],
  ]);
  assert.deepEqual(result.references, []);
});

void test("reports the diff line of each import added at the start of a line", () => {
  const diff = [
    "diff --git a/src/page.ts b/src/page.ts",
    "--- a/src/page.ts",
    "+++ b/src/page.ts",
    "@@ -1,3 +1,5 @@",
    "+const first = 1;",
    '+import { A1b } from "pkg-a";',
    '-import { Old } from "pkg-old";',
    "+const middle = 2;",
    '+import { B2c } from "pkg-b";',
  ].join("\n");

  assert.deepEqual(
    extractApiReferences(diff).imports.map((entry) => [
      entry.specifier,
      entry.line,
    ]),
    [
      ["pkg-a", 6],
      ["pkg-b", 9],
    ],
  );
});

void test("reports the line of each finding in the original text", () => {
  const answer = [
    "intro",
    `${fence}`,
    'import { A1b } from "pkg";',
    fence,
    "then `Missing` here",
  ].join("\n");

  const result = extractApiReferences(answer);

  assert.equal(result.imports[0].line, 3);
  assert.equal(result.references.find((r) => r.name === "Missing").line, 5);
});

void test("an answer that shows a diff block is read as an answer, with the block's added lines (an answer read as one diff fails)", () => {
  const answer = [
    "Use `KpiCard`:",
    `${fence}ts`,
    'import { TableView } from "pkg";',
    fence,
    `${fence}diff`,
    "@@ -1,2 +1,2 @@",
    '-import { Old } from "pkg-old";',
    '+import { New } from "pkg-new";',
    fence,
  ].join("\n");

  assert.equal(extractApiReferences(answer).mode, "markdown");
  assert.deepEqual(importsOf(answer), [
    ["pkg", ["TableView"]],
    ["pkg-new", ["New"]],
  ]);
  assert.deepEqual(referencesOf(answer), ["KpiCard"]);
});

void test("a fence closes only on the marker that opened it, at least as long (a toggle on every fence line fails)", () => {
  const answer = [
    `${fence}${fence[0]}md`,
    `${fence}ts`,
    'import { Inner } from "pkg-a";',
    fence,
    "~~~",
    'import { Between } from "pkg-b";',
    `${fence}${fence[0]}`,
    "Then `KpiCard`.",
  ].join("\n");

  assert.deepEqual(importsOf(answer), [
    ["pkg-a", ["Inner"]],
    ["pkg-b", ["Between"]],
  ]);
  assert.deepEqual(referencesOf(answer), ["KpiCard"]);
});
