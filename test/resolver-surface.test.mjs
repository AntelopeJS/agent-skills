import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { chmodSync, rmSync } from "node:fs";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  makeTempDir,
  removeDir,
  runScript,
  writeFile,
  writeJson,
} from "./helpers.mjs";
import { parseJson } from "../plugin/scripts/lib/json.mjs";
import { isRecord } from "../plugin/scripts/lib/values.mjs";

const SCRIPT = "resolve-interface.mjs";
const NAME = "@acme/interface-shop";
const LINE = "export declare const a: number;\n";

/**
 * Runs the resolver offline in a project that has one interface package installed.
 * @param {Record<string, unknown>} manifest The fields of its package.json besides the name and version.
 * @param {Record<string, string>} files
 * @param {string[]} args
 * @returns {string}
 */
function runWithPackage(manifest, files, args) {
  const root = makeTempDir();
  try {
    writeJson(join(root, "package.json"), {
      name: "consumer",
      dependencies: { [NAME]: "^1.0.0" },
    });
    const dir = join(root, "node_modules", NAME);
    writeJson(join(dir, "package.json"), {
      name: NAME,
      version: "1.0.0",
      ...manifest,
    });
    for (const [file, content] of Object.entries(files))
      writeFile(join(dir, file), content);
    return runScript(SCRIPT, root, [...args, "--offline"]);
  } finally {
    removeDir(root);
  }
}

/**
 * @param {Record<string, unknown>} manifest
 * @param {Record<string, string>} files
 * @returns {{ path: string, symbols: string[] }[]} What `show` lists, by import path.
 */
function show(manifest, files) {
  const shown = parseJson(
    runWithPackage(manifest, files, ["show", NAME, "--json"]),
  );
  if (!isRecord(shown) || !Array.isArray(shown.subpaths))
    assert.fail("show printed no subpaths");
  return shown.subpaths.map((part) => {
    if (!isRecord(part) || !Array.isArray(part.symbols))
      assert.fail("show printed a subpath without symbols");
    return {
      path: String(part.import),
      symbols: part.symbols.map((symbol) =>
        isRecord(symbol)
          ? `${String(symbol.kind)} ${String(symbol.name)}`
          : assert.fail("show printed a malformed symbol"),
      ),
    };
  });
}

void test("show lists every wildcard export under its own prefix (a listing that keeps the last wildcard, or drops its prefix, fails)", () => {
  const parts = show(
    {
      exports: {
        ".": { types: "./dist/index.d.ts" },
        "./*": { types: "./dist/*.d.ts" },
        "./logging": { types: "./dist/logging/index.d.ts" },
        "./logging/*": { types: "./dist/logging/*.d.ts" },
      },
    },
    {
      "dist/index.d.ts": LINE,
      "dist/errors.d.ts": LINE,
      "dist/logging/index.d.ts": LINE,
      "dist/logging/listener.d.ts": LINE,
    },
  );

  assert.deepEqual(
    parts.map((part) => part.path),
    [NAME, `${NAME}/errors`, `${NAME}/logging`, `${NAME}/logging/listener`],
  );
});

for (const [form, manifest] of Object.entries({
  "a string": { exports: "./dist/index.js" },
  "conditions without a subpath": {
    exports: { types: "./dist/index.d.ts", default: "./dist/index.js" },
  },
  "types nested under import": {
    exports: {
      ".": {
        import: { types: "./dist/index.d.ts", default: "./dist/index.js" },
      },
    },
  },
  "a script path": { exports: { ".": "./dist/index.js" } },
  "absent, with a types field": { types: "./dist/index.d.ts" },
}))
  void test(`show finds the root declarations when exports is ${form} (a reader of { ".": { types } } only fails)`, () => {
    assert.deepEqual(show(manifest, { "dist/index.d.ts": LINE }), [
      { path: NAME, symbols: ["const a"] },
    ]);
  });

void test("contract takes the most specific wildcard, as Node does (a first match in key order fails)", () => {
  const output = runWithPackage(
    {
      exports: {
        "./*": { types: "./dist/*.d.ts" },
        "./deep/*": { types: "./types/*.d.ts" },
      },
    },
    {
      "dist/deep/z.d.ts": "export declare const wrong: 1;\n",
      "types/z.d.ts": "export declare const right: 1;\n",
    },
    ["contract", NAME, "deep/z"],
  );

  assert.match(output, /const right/);
});

void test("show leaves out a subpath that exports maps to null (a wildcard listing that ignores exclusions fails)", () => {
  const parts = show(
    {
      exports: {
        "./*": { types: "./dist/*.d.ts" },
        "./internal": null,
      },
    },
    { "dist/open.d.ts": LINE, "dist/internal.d.ts": LINE },
  );

  assert.deepEqual(
    parts.map((part) => part.path),
    [`${NAME}/open`],
  );
});

void test("show names import aliases, type and multi-line export lists, const enums and $ names (a line-by-line reader of declarations fails)", () => {
  const [{ symbols }] = show(
    { exports: { ".": { types: "./dist/index.d.ts" } } },
    {
      "dist/index.d.ts": [
        "export import Get = routes.Get;",
        'export type { Body, Reply as Answer } from "./http";',
        "export {",
        "  one,",
        "  type Two,",
        '} from "./parts";',
        "export declare const enum Level {",
        "}",
        "export declare const $root: 1;",
        "export {};",
        "",
      ].join("\n"),
    },
  );

  assert.deepEqual([...symbols].sort(), [
    "const $root",
    "enum Level",
    "import Get",
    "re-export Answer",
    "re-export Body",
    "re-export Two",
    "re-export one",
  ]);
});

void test("list asks npm for more than its default page of 20 packages (a search without a limit fails)", () => {
  const root = makeTempDir();
  try {
    const npm = join(root, "bin", "npm");
    writeFile(
      npm,
      [
        "#!/usr/bin/env node",
        "const args = process.argv.slice(2);",
        'const at = args.indexOf("--searchlimit");',
        "const limit = at < 0 ? 20 : Number(args[at + 1]);",
        "const all = Array.from({ length: 25 }, (_, i) => ({ name: `@antelopejs/interface-n${i}`, version: '1.0.0' }));",
        "console.log(JSON.stringify(all.slice(0, limit)));",
      ].join("\n"),
    );
    chmodSync(npm, 0o755);
    writeJson(join(root, "app", "package.json"), { name: "consumer" });

    const rows = parseJson(
      runScript(SCRIPT, join(root, "app"), ["list", "--json"], {
        ...process.env,
        PATH: `${join(root, "bin")}${delimiter}${process.env.PATH}`,
      }),
    );

    assert.equal(Array.isArray(rows) ? rows.length : undefined, 25);
  } finally {
    removeDir(root);
  }
});

void test("an inherited object name is an unknown command (a plain property lookup exits 0 and prints nothing)", () => {
  assert.throws(
    () => runWithPackage({}, {}, ["constructor", NAME]),
    /unknown command 'constructor'/,
  );
});

void test("a package whose extraction was interrupted is fetched again (an extraction in place leaves a partial copy that is reused, and fails)", () => {
  const root = makeTempDir();
  try {
    const source = join(root, "source", "package");
    writeJson(join(source, "package.json"), {
      name: NAME,
      version: "1.0.0",
      exports: { ".": { types: "./dist/index.d.ts" } },
    });
    writeFile(join(source, "dist", "index.d.ts"), LINE);
    const npm = join(root, "bin", "npm");
    writeFile(
      npm,
      [
        "#!/bin/sh",
        'if [ "$1" = view ]; then',
        '  echo \'{"versions":["1.0.0"],"dist-tags":{"latest":"1.0.0"}}\'',
        "else",
        `  tar -czf "$4/shop.tgz" -C '${join(root, "source")}' package && echo '[{"filename":"shop.tgz"}]'`,
        "fi",
      ].join("\n"),
    );
    chmodSync(npm, 0o755);
    const tar = join(root, "broken", "tar");
    writeFile(
      tar,
      [
        "#!/bin/sh",
        `if [ "$1" = -czf ]; then touch "$2"; exit 0; fi`,
        `mkdir "$4/package" && cp '${join(source, "package.json")}' "$4/package"; exit 1`,
      ].join("\n"),
    );
    chmodSync(tar, 0o755);
    writeJson(join(root, "app", "package.json"), { name: "consumer" });
    const contract = () =>
      runScript(SCRIPT, join(root, "app"), ["contract", NAME], {
        ...process.env,
        AJS_RESOLVER_CACHE: join(root, "cache"),
        PATH: [join(root, "broken"), join(root, "bin"), process.env.PATH].join(
          delimiter,
        ),
      });

    assert.throws(contract, /could not resolve/);
    rmSync(tar);

    assert.match(contract(), /export declare const a/);
  } finally {
    removeDir(root);
  }
});

const HOST_EXPORTS = {
  "./interface": { types: "./dist/interface.d.ts" },
  "./interfaces/*": { types: "./dist/interfaces/*/index.d.ts" },
  "./interfaces/hidden": null,
};
const HOST_FILES = {
  "dist/interface.d.ts": LINE,
  "dist/interfaces/open/index.d.ts": LINE,
  "dist/interfaces/hidden/index.d.ts": LINE,
};

void test("show reads a host's ./interface that is one file (a walk of directories only shows an empty surface)", () => {
  const output = runWithPackage({ exports: HOST_EXPORTS }, HOST_FILES, [
    "show",
    `${NAME}/interface`,
  ]);

  assert.match(output, /const\s+a$/m);
});

void test("show fails on an interface the host does not have (an empty surface with exit 0 fails)", () => {
  assert.throws(
    () =>
      runWithPackage({ exports: HOST_EXPORTS }, HOST_FILES, [
        "show",
        `${NAME}/interfaces/nope`,
      ]),
    /has no interface 'interfaces\/nope'/,
  );
});

void test("list leaves out a host interface that exports maps to null (a listing of the directories fails)", () => {
  const output = runWithPackage({ exports: HOST_EXPORTS }, HOST_FILES, [
    "list",
  ]);

  assert.match(output, /interfaces\/open/);
  assert.doesNotMatch(output, /interfaces\/hidden/);
});

void test("contract piped to a reader that stops early prints no stack trace (an unhandled EPIPE fails)", async () => {
  const root = makeTempDir();
  try {
    writeJson(join(root, "package.json"), {
      name: "consumer",
      dependencies: { [NAME]: "^1.0.0" },
    });
    const dir = join(root, "node_modules", NAME);
    writeJson(join(dir, "package.json"), {
      name: NAME,
      version: "1.0.0",
      types: "./index.d.ts",
    });
    writeFile(join(dir, "index.d.ts"), LINE);
    const child = spawn(
      process.execPath,
      [
        fileURLToPath(new URL(`../plugin/scripts/${SCRIPT}`, import.meta.url)),
        "contract",
        NAME,
        "--offline",
      ],
      { cwd: root, stdio: ["ignore", "pipe", "pipe"] },
    );
    let stderr = "";
    child.stderr.on("data", (chunk) => (stderr += String(chunk)));
    child.stdout.destroy();

    await once(child, "close");

    assert.equal(stderr, "");
  } finally {
    removeDir(root);
  }
});

void test("show and contract read a host interface that exports maps to files outside the interfaces folder (a walk of that folder alone fails)", () => {
  const files = {
    "build/mail/dev.d.ts": "export declare const dev: 1;\n",
    "build/deep/kit/part.d.ts": "export declare const part: 1;\n",
  };
  const manifest = {
    exports: {
      "./interfaces/mail/dev": { types: "./build/mail/dev.d.ts" },
      "./interfaces/deep/*": { types: "./build/deep/*.d.ts" },
    },
  };
  const mail = `${NAME}/interfaces/mail`;

  const shown = runWithPackage(manifest, files, ["show", mail]);

  assert.match(shown, new RegExp(`import "${mail}/dev"\\n    const     dev`));
  assert.match(
    runWithPackage(manifest, files, ["contract", `${mail}/dev`]),
    /const dev: 1/,
  );
  assert.match(
    runWithPackage(manifest, files, [
      "contract",
      `${NAME}/interfaces/deep`,
      "kit/part",
    ]),
    /const part: 1/,
  );
});

/**
 * Runs `implementations auth` with a `fetch` that runs `body`.
 * @param {string} body
 * @param {string[]} [flags]
 * @returns {{ status: number | null, stdout: string, stderr: string }}
 */
function implementations(body, flags = []) {
  const root = makeTempDir();
  try {
    const preload = `globalThis.fetch = async () => { ${body} };`;
    return spawnSync(
      process.execPath,
      [
        "--import",
        `data:text/javascript,${encodeURIComponent(preload)}`,
        join(import.meta.dirname, "..", "plugin", "scripts", SCRIPT),
        "implementations",
        "auth",
        ...flags,
      ],
      { cwd: root, encoding: "utf8" },
    );
  } finally {
    removeDir(root);
  }
}

void test("implementations says there is no manifest only when the registry answers so (a failed lookup reported as no provider fails)", () => {
  const absent = implementations("return new Response('', { status: 404 });");
  assert.equal(absent.status, 0);
  assert.match(absent.stdout, /No manifest found for auth/);

  for (const { failed, reason } of [
    {
      failed: implementations("throw new TypeError('fetch failed');"),
      reason: /fetch failed/,
    },
    {
      failed: implementations("return new Response('', { status: 503 });"),
      reason: /503/,
    },
    { failed: implementations("", ["--offline"]), reason: /offline/ },
  ]) {
    assert.equal(failed.status, 1);
    assert.equal(failed.stdout, "");
    assert.match(failed.stderr, reason);
  }
});

void test("show --remote of a host interface by its short name reads the published copy, not the installed one", () => {
  const root = makeTempDir();
  try {
    /**
     * @param {string} dir
     * @param {string} version
     */
    const writeHost = (dir, version) => {
      writeJson(join(dir, "package.json"), {
        name: "@acme/mqtt",
        version,
        exports: { "./interface": { types: "./dist/interface.d.ts" } },
      });
      writeFile(join(dir, "dist", "interface.d.ts"), LINE);
    };
    const app = join(root, "app");
    writeJson(join(app, "package.json"), {
      name: "consumer",
      dependencies: { "@acme/mqtt": "^0.1.0" },
    });
    writeHost(join(app, "node_modules", "@acme", "mqtt"), "0.1.0");
    writeHost(join(root, "cache", "acme__mqtt", "9.0.0", "package"), "9.0.0");
    const npm = join(root, "bin", "npm");
    writeFile(
      npm,
      [
        "#!/bin/sh",
        'if [ "$2" != @acme/mqtt ]; then echo "npm error code E404" >&2; exit 1; fi',
        'echo \'{"versions":["0.1.0","9.0.0"],"dist-tags":{"latest":"9.0.0"}}\'',
      ].join("\n"),
    );
    chmodSync(npm, 0o755);

    const shown = runScript(SCRIPT, app, ["show", "mqtt", "--remote"], {
      ...process.env,
      AJS_RESOLVER_CACHE: join(root, "cache"),
      PATH: `${join(root, "bin")}${delimiter}${process.env.PATH}`,
    });

    assert.match(shown, /@acme\/mqtt v9\.0\.0, npm/);
  } finally {
    removeDir(root);
  }
});
