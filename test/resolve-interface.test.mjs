import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, symlinkSync } from "node:fs";
import { delimiter, join } from "node:path";
import { execFileSync } from "node:child_process";

import {
  link,
  makeTempDir,
  removeDir,
  writeFile,
  writeJson,
  runScript,
} from "./helpers.mjs";
import { parseJson } from "../plugin/scripts/lib/json.mjs";
import { isRecord } from "../plugin/scripts/lib/values.mjs";

const SCRIPT = "resolve-interface.mjs";
const OFFLINE = ["--offline"];
/** @type {string} */
let project;

/**
 * @param {string[]} args
 * @returns {unknown}
 */
function resolverJson(args) {
  return JSON.parse(runScript(SCRIPT, project, [...args, "--json"]));
}

before(() => {
  project = makeTempDir();
  writeJson(join(project, "package.json"), {
    name: "consumer",
    dependencies: { "@acme/interface-payments": "^1.0.0" },
  });
  const pkg = join(project, "node_modules", "@acme", "interface-payments");
  writeJson(join(pkg, "package.json"), {
    name: "@acme/interface-payments",
    version: "1.2.0",
    description: "Payments contract",
    exports: {
      ".": { types: "./dist/index.d.ts", default: "./dist/index.js" },
      "./refunds": {
        types: "./dist/refunds.d.ts",
        default: "./dist/refunds.js",
      },
    },
  });
  writeFile(
    join(pkg, "dist", "index.d.ts"),
    "export declare function Charge(amount: number): Promise<string>;\n",
  );
  writeFile(
    join(pkg, "dist", "refunds.d.ts"),
    "export interface Refund {\n    id: string;\n}\n",
  );
});

after(() => {
  removeDir(project);
});

void test("show resolves a bare name against a scope discovered from the project", () => {
  const result = resolverJson(["show", "payments", ...OFFLINE]);

  if (!isRecord(result) || !Array.isArray(result.subpaths))
    assert.fail("show printed no subpaths");
  assert.equal(result.package, "@acme/interface-payments");
  assert.equal(result.version, "1.2.0");
  assert.deepEqual(
    result.subpaths.map((s) => (isRecord(s) ? s.import : undefined)),
    ["@acme/interface-payments", "@acme/interface-payments/refunds"],
  );
});

void test("contract prints the .d.ts of a subpath", () => {
  const output = runScript(SCRIPT, project, [
    "contract",
    "@acme/interface-payments",
    "refunds",
    ...OFFLINE,
  ]);

  assert.match(output, /export interface Refund/);
});

void test("list includes locally installed interfaces when offline", () => {
  const rows = resolverJson(["list", ...OFFLINE]);

  assert.ok(
    Array.isArray(rows) &&
      rows.some(
        (row) =>
          isRecord(row) &&
          row.package === "@acme/interface-payments" &&
          row.source === "local",
      ),
  );
});

/**
 * @param {string} subpath An `exports` key of an installed interface package.
 * @param {unknown} target The export that key maps to.
 * @returns {string[]} The import paths `show` lists for it.
 */
function showPackageExport(subpath, target) {
  const root = makeTempDir();
  try {
    writeJson(join(root, "package.json"), {
      name: "consumer",
      dependencies: { "@acme/interface-wild": "^1.0.0" },
    });
    const pkg = join(root, "node_modules", "@acme", "interface-wild");
    writeJson(join(pkg, "package.json"), {
      name: "@acme/interface-wild",
      version: "1.0.0",
      exports: {
        ".": { types: "./dist/index.d.ts" },
        [subpath]: target,
      },
    });
    writeFile(
      join(pkg, "dist", "index.d.ts"),
      "export declare const a: number;\n",
    );
    writeFile(
      join(pkg, "dist", "extras.d.ts"),
      "export declare const b: number;\n",
    );
    writeFile(
      join(pkg, "dist", "extras.d.mts"),
      "export declare const b: number;\n",
    );
    const shown = parseJson(
      runScript(SCRIPT, root, [
        "show",
        "@acme/interface-wild",
        ...OFFLINE,
        "--json",
      ]),
    );
    if (!isRecord(shown) || !Array.isArray(shown.subpaths))
      assert.fail("show printed no subpaths");
    return shown.subpaths.map((s) => (isRecord(s) ? String(s.import) : ""));
  } finally {
    removeDir(root);
  }
}

void test("show lists the files behind a wildcard export whose types is a string", () => {
  assert.deepEqual(showPackageExport("./*", { types: "./dist/*.d.ts" }), [
    "@acme/interface-wild",
    "@acme/interface-wild/extras",
  ]);
});

void test("show reads a wildcard export whose types is a conditions object", () => {
  assert.deepEqual(
    showPackageExport("./*", {
      types: { import: "./dist/*.d.mts", require: "./dist/*.d.cts" },
    }),
    ["@acme/interface-wild", "@acme/interface-wild/extras"],
  );
});

void test("show reads an explicit subpath export whose types is a conditions object", () => {
  assert.deepEqual(
    showPackageExport("./extras", {
      types: { import: "./dist/extras.d.ts" },
    }),
    ["@acme/interface-wild", "@acme/interface-wild/extras"],
  );
});

void test("contract prints a nested file behind a wildcard export, as Node resolves the import", () => {
  const root = makeTempDir();
  try {
    writeJson(join(root, "package.json"), {
      name: "consumer",
      dependencies: { "@acme/interface-wild": "^1.0.0" },
    });
    const pkg = join(root, "node_modules", "@acme", "interface-wild");
    writeJson(join(pkg, "package.json"), {
      name: "@acme/interface-wild",
      version: "1.0.0",
      exports: {
        ".": { types: "./dist/index.d.ts" },
        "./*": { types: "./dist/*.d.ts" },
      },
    });
    writeFile(
      join(pkg, "dist", "index.d.ts"),
      "export declare const a: number;\n",
    );
    writeFile(
      join(pkg, "dist", "base", "table-view", "meta.d.ts"),
      "export declare const ArchiveField: () => PropertyDecorator;\n",
    );

    const output = runScript(SCRIPT, root, [
      "contract",
      "@acme/interface-wild",
      "base/table-view/meta",
      ...OFFLINE,
    ]);

    assert.match(
      output,
      /^\/\/ @acme\/interface-wild\/base\/table-view\/meta$/m,
    );
    assert.match(output, /export declare const ArchiveField/);
  } finally {
    removeDir(root);
  }
});

/**
 * Runs the resolver with an `npm` on PATH that answers one `npm view` of
 * `@acme/interface-payments` and fails any other or later call.
 * @param {string[]} args
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {string}
 */
function runWithOneNpmView(args, env = {}) {
  const bin = makeTempDir();
  try {
    const npm = join(bin, "npm");
    writeFile(
      npm,
      [
        "#!/bin/sh",
        'if [ -e "$0.called" ]; then echo "npm error second call" >&2; exit 1; fi',
        'touch "$0.called"',
        'if [ "$*" = "view @acme/interface-payments versions dist-tags --json" ]; then',
        '  echo \'{"versions":["1.0.0","1.2.0"],"dist-tags":{"latest":"1.2.0"}}\'',
        "else",
        '  echo "npm error unexpected arguments: $*" >&2; exit 1',
        "fi",
      ].join("\n"),
    );
    chmodSync(npm, 0o755);
    return runScript(SCRIPT, project, args, {
      ...process.env,
      ...env,
      PATH: `${bin}${delimiter}${process.env.PATH}`,
    });
  } finally {
    removeDir(bin);
  }
}

void test("versions lists the published versions and latest from a single npm call", () => {
  const output = runWithOneNpmView(["versions", "@acme/interface-payments"]);

  assert.equal(
    output,
    "installed: v1.2.0\nlatest:    v1.2.0\nv1.2.0\nv1.0.0\n",
  );
});

void test("show of a registry copy picks the version and lists versions from a single npm call", () => {
  const cache = makeTempDir();
  try {
    writeJson(
      join(
        cache,
        "acme__interface-payments",
        "1.2.0",
        "package",
        "package.json",
      ),
      { name: "@acme/interface-payments", version: "1.2.0" },
    );

    const shown = parseJson(
      runWithOneNpmView(
        ["show", "@acme/interface-payments", "--remote", "--json"],
        { AJS_RESOLVER_CACHE: cache },
      ),
    );

    if (!isRecord(shown)) assert.fail("show printed no object");
    assert.equal(shown.source, "npm");
    assert.equal(shown.latest, "1.2.0");
    assert.deepEqual(shown.availableVersions, ["1.2.0", "1.0.0"]);
  } finally {
    removeDir(cache);
  }
});

void test("an offline pinned host resolves the matching version the CLI cached", () => {
  const root = makeTempDir();
  try {
    writeJson(join(root, "package.json"), { name: "consumer" });
    for (const version of ["1.0.0", "2.0.0"]) {
      const dir = join(
        root,
        ".antelope",
        "cache",
        "@acme",
        `module-billing@${version}`,
      );
      writeJson(join(dir, "package.json"), {
        name: "@acme/module-billing",
        version,
        exports: { "./interface": { types: "./dist/interface.d.ts" } },
      });
      writeFile(
        join(dir, "dist", "interface.d.ts"),
        "export declare const a: number;\n",
      );
    }

    const shown = parseJson(
      runScript(SCRIPT, root, [
        "show",
        "@acme/module-billing@2.0.0/interface",
        ...OFFLINE,
        "--json",
      ]),
    );

    if (!isRecord(shown)) assert.fail("show printed no object");
    assert.equal(shown.version, "2.0.0");
  } finally {
    removeDir(root);
  }
});

void test("an offline pin finds the cached copy of that version beside other copies (a lookup of the installed or highest copy alone fails)", () => {
  const root = makeTempDir();
  const names = ["@acme/interface-shop", "@acme/module-billing"];
  try {
    writeJson(join(root, "package.json"), {
      name: "consumer",
      dependencies: Object.fromEntries(names.map((name) => [name, "^2.0.0"])),
    });
    for (const name of names)
      for (const [dir, version] of [
        [join("node_modules", name), "2.0.0"],
        [join(".antelope", "cache", `${name}@1.1.0`), "1.1.0"],
        [join(".antelope", "cache", `${name}@1.0.0`), "1.0.0"],
      ]) {
        const types = { types: "./index.d.ts" };
        writeJson(join(root, dir, "package.json"), {
          name,
          version,
          exports: { ".": types, "./interface": types },
        });
        writeFile(join(root, dir, "index.d.ts"), "export type A = 1;\n");
      }

    const versions = [`${names[0]}@1.0.0`, `${names[1]}@1.0.0/interface`].map(
      (spec) => {
        const shown = parseJson(
          runScript(SCRIPT, root, ["show", spec, ...OFFLINE, "--json"]),
        );
        return isRecord(shown) ? shown.version : undefined;
      },
    );

    assert.deepEqual(versions, ["1.0.0", "1.0.0"]);
  } finally {
    removeDir(root);
  }
});

const PRIVATE_LINE = "export declare const outsideThePackage: string;\n";

/**
 * Prints one subpath of an installed `@acme/interface-far`, beside which the
 * project holds `private.d.ts`, `notes/a.d.ts` and `interfaces/far/index.d.ts`.
 * @param {string} spec
 * @param {string} subpath
 * @param {Record<string, unknown>} manifest
 * @param {(pkg: string, root: string) => void} [prepare]
 * @returns {string} The output of `contract`, or its error.
 */
function contractOfFar(spec, subpath, manifest, prepare) {
  const root = makeTempDir();
  try {
    writeJson(join(root, "package.json"), {
      name: "consumer",
      dependencies: { "@acme/interface-far": "^1.0.0" },
    });
    for (const file of [
      "private.d.ts",
      "notes/a.d.ts",
      "interfaces/far/index.d.ts",
    ])
      writeFile(join(root, file), PRIVATE_LINE);
    const pkg = join(root, "node_modules", "@acme", "interface-far");
    writeJson(join(pkg, "package.json"), {
      name: "@acme/interface-far",
      version: "1.0.0",
      ...manifest,
    });
    writeFile(
      join(pkg, "dist", "index.d.ts"),
      "export declare const inside: string;\n",
    );
    prepare?.(pkg, root);
    try {
      return runScript(SCRIPT, root, ["contract", spec, subpath, ...OFFLINE]);
    } catch (error) {
      return String(isRecord(error) ? error.stderr : error);
    }
  } finally {
    removeDir(root);
  }
}

const FAR = "@acme/interface-far";
const UP = "../../../";

for (const [route, output] of Object.entries({
  "an exports path": () =>
    contractOfFar(FAR, "x", { exports: { "./x": `${UP}private.d.ts` } }),
  "a typesVersions path": () =>
    contractOfFar(FAR, "x", {
      typesVersions: { "*": { x: [`${UP}private.d.ts`] } },
    }),
  "a listed wildcard folder": () =>
    contractOfFar(FAR, "a", {
      exports: { "./*": { types: `./${UP}notes/*.d.ts` } },
    }),
  "a wildcard file": () =>
    contractOfFar(FAR, "notes/a", {
      exports: { "./*": { types: `./${UP}*.d.ts` } },
    }),
  "a baseUrl": () =>
    contractOfFar(`${FAR}/interfaces/far`, ".", {
      antelopeJs: { baseUrl: UP },
      exports: { "./interfaces/*": "./dist/*.js" },
    }),
  "a link in the package": () =>
    contractOfFar(
      FAR,
      "x",
      { exports: { "./x": "./dist/x.d.ts" } },
      (pkg, root) => {
        symlinkSync(join(root, "private.d.ts"), join(pkg, "dist", "x.d.ts"));
      },
    ),
}))
  void test(`contract prints no file outside the package that ${route} leads to`, () => {
    const printed = output();

    assert.doesNotMatch(printed, /outsideThePackage/);
    assert.match(printed, /No subpath/);
  });

void test("contract follows a link to another file of the same package", () => {
  assert.match(
    contractOfFar(FAR, "x", { exports: { "./x": "./types/x.d.ts" } }, (pkg) => {
      symlinkSync("dist", join(pkg, "types"));
      symlinkSync("index.d.ts", join(pkg, "dist", "x.d.ts"));
    }),
    /export declare const inside/,
  );
});

void test("contract reads a package that node_modules links to its store, and declarations at its root", () => {
  const root = makeTempDir();
  try {
    writeJson(join(root, "app", "package.json"), {
      name: "consumer",
      dependencies: { "@acme/interface-far": "^1.0.0" },
    });
    const store = join(root, "store", "interface-far");
    writeJson(join(store, "package.json"), {
      name: FAR,
      version: "1.0.0",
      exports: { "./*": { types: "./*.d.ts" } },
    });
    writeFile(join(store, "x.d.ts"), "export declare const inside: string;\n");
    link(store, join(root, "app", "node_modules", "@acme", "interface-far"));

    assert.match(
      runScript(SCRIPT, join(root, "app"), ["contract", FAR, "x", ...OFFLINE]),
      /export declare const inside/,
    );
  } finally {
    removeDir(root);
  }
});

void test("a fetched archive whose package folder is a link is refused", () => {
  const root = makeTempDir();
  try {
    const packed = join(root, "packed");
    writeJson(join(root, "elsewhere", "package.json"), {
      name: FAR,
      version: "1.0.0",
      exports: { ".": "./index.d.ts" },
    });
    writeFile(join(root, "elsewhere", "index.d.ts"), PRIVATE_LINE);
    writeFile(join(packed, "README.md"), "");
    symlinkSync(join(root, "elsewhere"), join(packed, "package"));
    execFileSync("tar", ["-czf", join(root, "far.tgz"), "-C", packed, "."]);
    writeJson(join(root, "app", "package.json"), { name: "consumer" });
    const npm = join(root, "bin", "npm");
    writeFile(
      npm,
      [
        "#!/bin/sh",
        'if [ "$1" = view ]; then',
        '  echo \'{"versions":["1.0.0"],"dist-tags":{"latest":"1.0.0"}}\'',
        "else",
        `  cp '${join(root, "far.tgz")}' "$4" && echo '[{"filename":"far.tgz"}]'`,
        "fi",
      ].join("\n"),
    );
    chmodSync(npm, 0o755);

    assert.throws(
      () =>
        runScript(SCRIPT, join(root, "app"), ["contract", FAR], {
          ...process.env,
          AJS_RESOLVER_CACHE: join(root, "cache"),
          PATH: `${join(root, "bin")}${delimiter}${process.env.PATH}`,
        }),
      /extracted tarball has no package/,
    );
  } finally {
    removeDir(root);
  }
});
