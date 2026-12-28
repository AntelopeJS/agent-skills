import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { chmodSync } from "node:fs";
import { join } from "node:path";

import { verifyText } from "../scripts/lib/verify.mjs";
import { compareText } from "../plugin/scripts/lib/values.mjs";
import { makeTempDir, removeDir, writeFile, writeJson } from "./helpers.mjs";

const fence = "```";
/** @type {string} */
let project;
/** @type {string} */
let interfacesDir;

/**
 * @param {string} base
 * @param {string} name
 * @param {Record<string, unknown>} manifest
 * @param {Record<string, string>} files
 * @returns {void}
 */
function writePackage(base, name, manifest, files) {
  const dir = join(base, "node_modules", ...name.split("/"));
  writeJson(join(dir, "package.json"), { name, version: "1.0.0", ...manifest });
  for (const [path, content] of Object.entries(files))
    writeFile(join(dir, path), content);
}

before(() => {
  project = makeTempDir();
  writeJson(join(project, "package.json"), { name: "app" });
  writePackage(
    project,
    "@antelopejs/interface-dms",
    {
      exports: {
        ".": { types: "./dist/index.d.ts", default: "./dist/index.js" },
        "./base": {
          types: "./dist/base/index.d.ts",
          default: "./dist/base/index.js",
        },
        "./package.json": "./package.json",
      },
    },
    {
      "dist/index.d.ts":
        "export declare function RegisterPage(): ClassDecorator;\nexport { PageController as Controller } from './page';\n",
      "dist/page.d.ts": "export declare abstract class PageController {}\n",
      "dist/base/index.d.ts":
        "export * from './kpi-card';\nexport * from './table-view';\nexport * as Charts from './chart';\n",
      "dist/base/kpi-card.d.ts":
        "/** export declare function NotReal(): void; */\nexport declare function KpiCard(): void;\n",
      "dist/base/table-view/index.d.ts":
        "export {\n  TableView,\n  type TableViewOptions,\n} from './factory';\n",
      "dist/base/chart.d.ts": "export declare const ChartCard: unknown;\n",
    },
  );
  writePackage(
    project,
    "@antelopejs/legacy",
    { types: "lib/main.d.ts" },
    { "lib/main.d.ts": "export interface LegacyThing {}\n" },
  );
  writePackage(
    project,
    "@antelopejs/interface-api",
    { types: "dist/index.d.ts" },
    {
      "dist/index.d.ts":
        'import * as routeDecorators from "./route-decorators";\nimport * as parameterDecorators from "./parameter-decorators";\nexport import Get = routeDecorators.Get;\nexport import Post = routeDecorators.Post;\nexport import JSONBody = parameterDecorators.JSONBody;\n',
    },
  );
  writePackage(
    project,
    "untyped-lib",
    { main: "index.js" },
    { "index.js": "module.exports = {};\n" },
  );

  interfacesDir = makeTempDir();
  const contract = join(interfacesDir, "interface-dms-mailing");
  writeJson(join(contract, "package.json"), {
    name: "@antelopejs/interface-dms-mailing",
    version: "0.7.0",
    exports: { ".": { types: "./dist/index.d.ts" } },
  });
  writeFile(
    join(contract, "dist", "index.d.ts"),
    "export declare function SendTemplate(): Promise<void>;\n",
  );
});

after(() => {
  removeDir(project);
  removeDir(interfacesDir);
});

/**
 * @param {string} text
 * @returns {Promise<import("../scripts/lib/verify.mjs").Report>}
 */
function verify(text) {
  return verifyText(text, {
    project,
    offline: true,
    env: { ...process.env, AJS_INTERFACES_DIR: interfacesDir },
  });
}

/**
 * @param {import("../scripts/lib/verify.mjs").Report} report
 * @returns {string[]}
 */
function unknownNames(report) {
  return report.findings.map((finding) => finding.name).sort();
}

void test("accepts names exported through export *, aliases and directory indexes", async () => {
  const report = await verify(
    `${fence}ts\nimport { KpiCard, TableView, Charts } from "@antelopejs/interface-dms/base";\nimport { RegisterPage, Controller } from "@antelopejs/interface-dms";\n${fence}`,
  );

  assert.deepEqual(report.findings, []);
  assert.equal(report.checked, 7);
});

void test("accepts names exported through export import aliases", async () => {
  const report = await verify(
    `${fence}ts\nimport { Get, Post, JSONBody, Patch } from "@antelopejs/interface-api";\n${fence}`,
  );

  assert.deepEqual(unknownNames(report), ["Patch"]);
});

void test("reports a name the module does not export, ignoring commented-out declarations", async () => {
  const report = await verify(
    `${fence}\nimport { NotReal, KpiCards } from "@antelopejs/interface-dms/base";\n${fence}`,
  );

  assert.deepEqual(unknownNames(report), ["KpiCards", "NotReal"]);
  assert.equal(report.findings[0].kind, "import");
  assert.equal(report.findings[0].line, 2);
});

void test("reports a subpath the package does not export", async () => {
  const report = await verify(
    `${fence}\nimport { KpiCard } from "@antelopejs/interface-dms/blocks";\n${fence}`,
  );

  assert.deepEqual(
    report.findings.map((f) => [f.kind, f.name]),
    [["subpath", "@antelopejs/interface-dms/blocks"]],
  );
});

void test("reads packages without an exports map from their types field", async () => {
  const report = await verify(
    `${fence}\nimport { LegacyThing, Nope } from "@antelopejs/legacy";\n${fence}`,
  );

  assert.deepEqual(unknownNames(report), ["Nope"]);
});

void test("checks node built-ins against their runtime exports", async () => {
  const report = await verify(
    `${fence}\nimport { readFileSync, readEverything } from "node:fs";\n${fence}`,
  );

  assert.deepEqual(unknownNames(report), ["readEverything"]);
});

void test("flags a missing AntelopeJS package and leaves other missing or untyped packages unchecked", async () => {
  const report = await verify(
    `${fence}\nconst { DatabaseService } = require("@antelopejs/core");\nimport { x } from "lodash";\nimport { y } from "untyped-lib";\n${fence}`,
  );

  assert.deepEqual(
    report.findings.map((f) => [f.kind, f.name]),
    [["package", "@antelopejs/core"]],
  );
  assert.deepEqual(report.unchecked.map((u) => u.specifier).sort(compareText), [
    "lodash",
    "untyped-lib",
  ]);
});

void test("falls back to the interface resolver for an interface package that is not installed", async () => {
  const report = await verify(
    `${fence}\nimport { SendTemplate, SendMail } from "@antelopejs/interface-dms-mailing";\n${fence}`,
  );

  assert.deepEqual(unknownNames(report), ["SendMail"]);
  assert.equal(
    report.packages.find(
      (p) => p.specifier === "@antelopejs/interface-dms-mailing",
    ).source,
    "resolver",
  );
});

void test("checks unimported API names of an answer against every installed AntelopeJS package", async () => {
  const report = await verify(
    "Wrap it in `KpiCard` and call `DatabaseService.find()`.",
  );

  assert.deepEqual(unknownNames(report), ["DatabaseService"]);
  assert.equal(report.findings[0].kind, "reference");
});

void test("counts the invented rate over every checked name", async () => {
  const report = await verify(
    "`KpiCard`, `TableView`, `DatabaseService` and `RegisterPage`.",
  );

  assert.equal(report.checked, 4);
  assert.equal(report.inventedRate, 0.25);
});

void test("names reachable only through a `*` exports pattern count as known", async () => {
  const dir = join(project, "node_modules", "@antelopejs", "interface-wild");
  writeJson(join(dir, "package.json"), {
    name: "@antelopejs/interface-wild",
    exports: {
      ".": { types: "./dist/index.d.ts" },
      "./*": { types: "./dist/*.d.ts" },
    },
  });
  writeFile(join(dir, "dist", "index.d.ts"), "export {};\n");
  writeFile(
    join(dir, "dist", "base", "custom.d.ts"),
    "export declare function CustomBlock(name: string): void;\n",
  );

  const imported = await verify(
    `${fence}\nimport { CustomBlock } from "@antelopejs/interface-wild/base/custom";\n${fence}`,
  );
  const referenced = await verify("Declare it with `CustomBlock`.");

  assert.deepEqual(imported.findings, []);
  assert.deepEqual(referenced.findings, []);
});

void test("survives export * cycles between declaration files", async () => {
  const dir = join(project, "node_modules", "@antelopejs", "interface-cycle");
  writeJson(join(dir, "package.json"), {
    name: "@antelopejs/interface-cycle",
    types: "a.d.ts",
  });
  writeFile(
    join(dir, "a.d.ts"),
    "export * from './b';\nexport declare const A1: number;\n",
  );
  writeFile(
    join(dir, "b.d.ts"),
    "export * from './a';\nexport declare const B1: number;\n",
  );

  const report = await verify(
    `${fence}\nimport { A1, B1, C1 } from "@antelopejs/interface-cycle";\n${fence}`,
  );

  assert.deepEqual(unknownNames(report), ["C1"]);
});

void test("reads a package whose exports is null from its types field", async () => {
  const dir = join(project, "node_modules", "@antelopejs", "null-exports");
  writeJson(join(dir, "package.json"), {
    name: "@antelopejs/null-exports",
    exports: null,
    main: "./dist/index.js",
    types: "./dist/index.d.ts",
  });
  writeFile(
    join(dir, "dist", "index.d.ts"),
    "export declare const NullExported: 1;\n",
  );

  const imported = await verify(
    `${fence}\nimport { NullExported, Missing } from "@antelopejs/null-exports";\n${fence}`,
  );
  const referenced = await verify("Read it from `NullExported`.");

  assert.deepEqual(unknownNames(imported), ["Missing"]);
  assert.deepEqual(referenced.findings, []);
});

void test("reads a package ajs cached in a name@version folder", async () => {
  const cached = makeTempDir();
  try {
    writeJson(join(cached, "package.json"), { name: "app" });
    const dir = join(
      cached,
      ".antelope",
      "cache",
      "@antelopejs",
      "dms-cached@1.0.0",
    );
    writeJson(join(dir, "package.json"), {
      name: "@antelopejs/dms-cached",
      version: "1.0.0",
      exports: { ".": { types: "./index.d.ts" } },
    });
    writeFile(
      join(dir, "index.d.ts"),
      "export declare function RegisterPage(): void;\n",
    );

    const report = await verifyText(
      `${fence}ts\nimport { RegisterPage, Invented } from "@antelopejs/dms-cached";\n${fence}`,
      {
        project: cached,
        offline: true,
        env: { ...process.env, AJS_INTERFACES_DIR: interfacesDir },
      },
    );

    assert.deepEqual(unknownNames(report), ["Invented"]);
  } finally {
    removeDir(cached);
  }
});

void test("leaves a missing package of a scope other than AntelopeJS's unchecked (a check of every imported scope fails)", async () => {
  const report = await verify(
    `${fence}\nimport { z } from "@hapi/joi";\n${fence}`,
  );

  assert.deepEqual(report.findings, []);
  assert.deepEqual(report.unchecked, [
    { specifier: "@hapi/joi", reason: "not installed" },
  ]);
});

void test("does not call a type of a node built-in invented (a check against the runtime exports alone fails)", async () => {
  const report = await verify(
    `${fence}\nimport { spawn, SpawnOptions, spawnAll } from "node:child_process";\n${fence}`,
  );

  assert.deepEqual(unknownNames(report), ["spawnAll"]);
  assert.equal(report.checked, 3);
});

void test("reads every file of an export * cycle whole, whichever is read first (a cache filled inside the cycle fails)", async () => {
  writePackage(
    project,
    "@antelopejs/interface-loop",
    { exports: { "./*": { types: "./*.d.ts" } } },
    {
      "a.d.ts": "export * from './b';\nexport declare const InA: 1;\n",
      "b.d.ts": "export * from './a';\nexport declare const InB: 1;\n",
      "c.d.ts": "export * from './gone';\nexport declare const InC: 1;\n",
    },
  );

  const report = await verify(
    [
      fence,
      'import { InA, InB } from "@antelopejs/interface-loop/a";',
      'import { InA as A, InB as B, InD } from "@antelopejs/interface-loop/b";',
      fence,
    ].join("\n"),
  );
  const unreadable = await verify(
    `${fence}\nimport { FromGone } from "@antelopejs/interface-loop/c";\n${fence}`,
  );

  assert.deepEqual(unknownNames(report), ["InD"]);
  assert.deepEqual(unreadable.findings, []);
});

void test("follows export type * and names export type * as (a reader of plain export * calls their names invented, and fails)", async () => {
  writePackage(
    project,
    "@antelopejs/interface-typestar",
    { types: "index.d.ts" },
    {
      "index.d.ts":
        "export type * from './shapes';\nexport type * as Shapes from './shapes';\n",
      "shapes.d.ts": "export interface Square { side: number }\n",
    },
  );

  const report = await verify(
    `${fence}\nimport type { Shapes, Square, Circle } from "@antelopejs/interface-typestar";\n${fence}`,
  );

  assert.deepEqual(unknownNames(report), ["Circle"]);
});

void test("reads the declarations after a string that holds a comment marker (a strip of comments that ignores strings fails)", async () => {
  writePackage(
    project,
    "@antelopejs/interface-globs",
    { types: "index.d.ts" },
    {
      "index.d.ts": [
        'export declare const Sources: "src/*";',
        "export declare const Hidden: 1;",
        "/** It's export declare const Commented: 1; */",
        "",
      ].join("\n"),
    },
  );

  const report = await verify(
    `${fence}\nimport { Sources, Hidden, Commented } from "@antelopejs/interface-globs";\n${fence}`,
  );

  assert.deepEqual(unknownNames(report), ["Commented"]);
});

void test("leaves a relative import unchecked in a project with an exports map (a lookup of a package named .. fails)", async () => {
  const mapped = makeTempDir();
  try {
    writeJson(join(mapped, "package.json"), {
      name: "app",
      exports: { ".": "./index.js" },
    });

    const report = await verifyText(
      `${fence}\nimport { A } from "../lib/a";\nimport { B } from "..";\n${fence}`,
      { project: mapped, offline: true },
    );

    assert.deepEqual(report.findings, []);
    assert.deepEqual(
      report.unchecked.map((entry) => entry.specifier),
      ["../lib/a", ".."],
    );
  } finally {
    removeDir(mapped);
  }
});

void test("calls an interface package missing only when npm says so, not when npm cannot be asked", async () => {
  const bin = makeTempDir();
  const text = `${fence}\nimport { GetClient } from "@antelopejs/interface-redis";\n${fence}`;
  /** @param {string} code */
  const withNpm = (code) => {
    writeFile(
      join(bin, "npm"),
      `#!/bin/sh\necho "npm error code ${code}" >&2\nexit 1\n`,
    );
    chmodSync(join(bin, "npm"), 0o755);
    return verifyText(text, {
      project,
      env: {
        ...process.env,
        AJS_INTERFACES_DIR: interfacesDir,
        AJS_RESOLVER_CACHE: join(bin, "cache"),
        PATH: `${bin}:${process.env.PATH}`,
      },
    });
  };
  try {
    const unpublished = await withNpm("E404");
    const unreachable = [await withNpm("ECONNREFUSED"), await verify(text)];

    assert.deepEqual(unknownNames(unpublished), [
      "@antelopejs/interface-redis",
    ]);
    for (const report of unreachable) {
      assert.deepEqual(report.findings, []);
      assert.deepEqual(
        report.unchecked.map((entry) => entry.specifier),
        ["@antelopejs/interface-redis"],
      );
    }
  } finally {
    removeDir(bin);
  }
});

void test("reads every name of one declaration and no member of a namespace", async () => {
  writePackage(
    project,
    "@antelopejs/interface-lists",
    { types: "index.d.ts" },
    {
      "index.d.ts": [
        "export declare const One: { a: string; b: [x: 1, Fake: 2] }, Two: (x: 1, NotOne: 2) => void, Three: 'a, Quoted: b';",
        "export declare namespace Charts {",
        '  const brace: "}";',
        "  namespace Deep { export const Deeper: 1; }",
        "  export const Inner: 1;",
        "}",
        "export declare const After: 1",
        "export declare const Last: 1;",
      ].join("\n"),
    },
  );

  const report = await verify(
    [
      fence,
      'import { One, Two, Three, Charts, After, Last } from "@antelopejs/interface-lists";',
      'import { Fake, NotOne, Quoted, Deeper, Inner } from "@antelopejs/interface-lists";',
      fence,
    ].join("\n"),
  );

  assert.deepEqual(unknownNames(report), [
    "Deeper",
    "Fake",
    "Inner",
    "NotOne",
    "Quoted",
  ]);
});
