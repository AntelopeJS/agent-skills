import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { isBuiltin } from "node:module";
import { fileURLToPath } from "node:url";

import { parseJson } from "../../plugin/scripts/lib/json.mjs";
import {
  declarationAt,
  entryDts,
  exportsMap,
  patternMatches,
  typesTarget,
} from "../../plugin/scripts/lib/package-exports.mjs";
import { readManifest } from "../../plugin/scripts/lib/resolver/support.mjs";
import { cachedModuleDirs } from "../../plugin/scripts/lib/module-cache.mjs";
import { isRecord, isText } from "../../plugin/scripts/lib/values.mjs";

/**
 * @typedef {import("../../plugin/scripts/lib/resolver/support.mjs").PackageManifest} PackageManifest
 */

/**
 * @typedef {object} FileNames
 * @property {Set<string>} names
 * @property {boolean} permissive
 */

/**
 * @typedef {object} ModuleResolution
 * @property {string} specifier
 * @property {string} status
 * @property {string} [source]
 * @property {FileNames} [names]
 */

/**
 * @typedef {object} PackageEntry
 * @property {string} dir
 * @property {PackageManifest} pkg
 * @property {string} source
 */

/**
 * @typedef {object} ResolverContext
 * @property {string} project
 * @property {boolean} offline
 * @property {NodeJS.ProcessEnv} env
 */

const RESOLVER_SCRIPT = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "plugin",
  "scripts",
  "resolve-interface.mjs",
);
const INTERFACE_PACKAGE_RE = /^@[^/]+\/interface-/;
const RESOLVER_TIMEOUT_MS = 120_000;
const STRING_OR_COMMENT_RE =
  /(["'`])(?:\\.|(?!\1)[^\\\n])*\1|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g;
const DECLARATION_RE =
  /\bexport\s+(?:declare\s+)?(?:default\s+)?(?:abstract\s+)?(?:async\s+)?(?:const\s+enum|class|interface|type|enum|const|function\*?|namespace|module|let|var|import)\s+([A-Za-z_$][\w$]*)/g;
const NAMED_EXPORT_RE = /\bexport\s+(?:type\s+)?\{([^}]*)\}/g;
const STAR_AS_RE =
  /\bexport\s+(?:type\s+)?\*\s+as\s+([A-Za-z_$][\w$]*)\s+from/g;
const STAR_RE = /\bexport\s+(?:type\s+)?\*\s+from\s*["']([^"']+)["']/g;
const DEFAULT_RE = /\bexport\s+default\b/;
const EXPORT_ASSIGNMENT_RE = /\bexport\s*=/;

export const STATUS = {
  ok: "ok",
  builtin: "builtin",
  untyped: "untyped",
  missingPackage: "missing-package",
  missingSubpath: "missing-subpath",
};

/**
 * Resolves what a module specifier really exports, from the `.d.ts` files of
 * the installed package: `exports` map (conditions and `*` patterns), or the
 * legacy `types` field, following `export *` chains across files and packages.
 * Interface packages that are not installed are fetched through the contract
 * resolver (plugin/scripts/resolve-interface.mjs), which reads them from npm.
 *
 * @param {string} specifier
 * @returns {{ name: string, subpath: string }}
 */
export function splitSpecifier(specifier) {
  const parts = specifier.split("/");
  const size = specifier.startsWith("@") ? 2 : 1;
  return {
    name: parts.slice(0, size).join("/"),
    subpath: parts.slice(size).join("/"),
  };
}

/**
 * @param {string} dir
 * @returns {string[]}
 */
function ancestors(dir) {
  const parent = dirname(dir);
  return parent === dir ? [dir] : [dir, ...ancestors(parent)];
}

/**
 * @param {string} project
 * @param {string} name
 * @returns {string | null}
 */
function localPackageDir(project, name) {
  const candidates = ancestors(resolve(project)).flatMap((dir) => [
    join(dir, "node_modules", name),
    ...cachedModuleDirs(dir, name),
  ]);
  return (
    candidates.find((dir) => existsSync(join(dir, "package.json"))) ?? null
  );
}

/**
 * @param {ResolverContext} context
 * @param {string} name
 * @returns {string | null}
 */
function resolverPackageDir(context, name) {
  if (!INTERFACE_PACKAGE_RE.test(name)) return null;
  const args = [
    RESOLVER_SCRIPT,
    "show",
    name,
    "--json",
    ...(context.offline ? ["--offline"] : []),
  ];
  try {
    const output = execFileSync(process.execPath, args, {
      cwd: context.project,
      env: context.env,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: RESOLVER_TIMEOUT_MS,
    });
    const shown = parseJson(output);
    return isRecord(shown) && isText(shown.location) ? shown.location : null;
  } catch {
    return null;
  }
}

/**
 * @param {string} text
 * @returns {string[]}
 */
function exportedNames(text) {
  const named = [...text.matchAll(NAMED_EXPORT_RE)].flatMap((match) =>
    match[1]
      .split(",")
      .map((token) => token.trim().replace(/^type\s+/, ""))
      .filter(Boolean)
      .map((token) =>
        token
          .split(/\s+as\s+/)
          .pop()
          .trim(),
      ),
  );
  return [
    ...[...text.matchAll(DECLARATION_RE)].map((match) => match[1]),
    ...[...text.matchAll(STAR_AS_RE)].map((match) => match[1]),
    ...named,
    ...(DEFAULT_RE.test(text) ? ["default"] : []),
  ];
}

/**
 * What one declaration file exports by itself, and the modules it re-exports whole.
 * @param {string} file
 * @returns {FileNames & { stars: string[] }}
 */
function readExports(file) {
  const text = readFileSync(file, "utf8").replace(
    STRING_OR_COMMENT_RE,
    (match) => (match.startsWith("/") ? "" : match),
  );
  return {
    names: new Set(exportedNames(text)),
    permissive: EXPORT_ASSIGNMENT_RE.test(text),
    stars: [...text.matchAll(STAR_RE)].map((match) => match[1]),
  };
}

/** Resolves module specifiers against one project, with its own caches. */
export class ModuleResolver {
  /** @type {ResolverContext} */
  #context;
  /** @type {Map<string, PackageEntry | null>} */
  #packages = new Map();
  /** @type {Map<string, Promise<FileNames>>} */
  #files = new Map();
  /** @type {Map<string, ReturnType<typeof readExports>>} */
  #own = new Map();
  /** @type {Map<string, Promise<ModuleResolution>>} */
  #modules = new Map();

  /**
   * @param {{ project: string, offline?: boolean, env?: NodeJS.ProcessEnv }} options
   */
  constructor({ project, offline = false, env = process.env }) {
    this.#context = { project: resolve(project), offline, env };
  }

  /** @returns {string} */
  get project() {
    return this.#context.project;
  }

  /**
   * @param {string} name
   * @returns {PackageEntry | null}
   */
  #packageEntry(name) {
    if (!this.#packages.has(name)) {
      const local = localPackageDir(this.project, name);
      const dir = local ?? resolverPackageDir(this.#context, name);
      this.#packages.set(
        name,
        dir
          ? {
              dir,
              pkg: readManifest(join(dir, "package.json")),
              source: local ? "local" : "resolver",
            }
          : null,
      );
    }
    return this.#packages.get(name);
  }

  /**
   * @param {string} file
   * @returns {ReturnType<typeof readExports>}
   */
  #ownExports(file) {
    const own = this.#own.get(file) ?? readExports(file);
    this.#own.set(file, own);
    return own;
  }

  /**
   * The declaration file behind a specifier that `fromFile` re-exports whole.
   * @param {string} specifier
   * @param {string} fromFile
   * @returns {string | null}
   */
  #starFile(specifier, fromFile) {
    if (specifier.startsWith("."))
      return declarationAt(resolve(dirname(fromFile), specifier));
    const { name, subpath } = splitSpecifier(specifier);
    const entry = this.#packageEntry(name);
    return entry ? (entryDts(entry.dir, entry.pkg, subpath).dts ?? null) : null;
  }

  /**
   * @param {string} file
   * @returns {Promise<FileNames>}
   */
  #fileNames(file) {
    if (!this.#files.has(file))
      this.#files.set(file, this.#readFileNames(file));
    return this.#files.get(file);
  }

  /**
   * The names a file exports, those of every file it re-exports included. A
   * re-export that leads to no file makes the result permissive.
   * @param {string} file
   * @returns {Promise<FileNames>}
   */
  async #readFileNames(file) {
    const names = new Set(this.#ownExports(file).names);
    let permissive = false;
    const reached = new Set([file]);
    for (const current of reached) {
      const own = this.#ownExports(current);
      for (const name of own.names) if (name !== "default") names.add(name);
      permissive ||= own.permissive;
      for (const specifier of own.stars) {
        if (isBuiltin(specifier)) {
          const builtin = await this.resolveModule(specifier);
          for (const name of builtin.names?.names ?? []) names.add(name);
          continue;
        }
        const target = this.#starFile(specifier, current);
        if (target) reached.add(target);
        else permissive = true;
      }
    }
    return { names, permissive };
  }

  /**
   * @param {string} specifier
   * @returns {Promise<ModuleResolution>}
   */
  async #builtinModule(specifier) {
    /** @type {unknown} */
    const runtime = await import(specifier);
    return {
      specifier,
      status: STATUS.builtin,
      source: "node",
      names: {
        names: new Set(isRecord(runtime) ? Object.keys(runtime) : []),
        permissive: false,
      },
    };
  }

  /**
   * @param {string} specifier
   * @returns {Promise<ModuleResolution>}
   */
  async #packageModule(specifier) {
    const { name, subpath } = splitSpecifier(specifier);
    const entry = this.#packageEntry(name);
    if (!entry) return { specifier, status: STATUS.missingPackage };
    const { dts, missing } = entryDts(entry.dir, entry.pkg, subpath);
    if (missing)
      return { specifier, status: STATUS.missingSubpath, source: entry.source };
    if (!dts)
      return { specifier, status: STATUS.untyped, source: entry.source };
    return {
      specifier,
      status: STATUS.ok,
      source: entry.source,
      names: await this.#fileNames(dts),
    };
  }

  /**
   * `{ specifier, status, source?, names?: { names: Set, permissive } }`
   * @param {string} specifier
   * @returns {Promise<ModuleResolution>}
   */
  resolveModule(specifier) {
    if (!this.#modules.has(specifier)) {
      this.#modules.set(
        specifier,
        isBuiltin(specifier)
          ? this.#builtinModule(specifier)
          : this.#packageModule(specifier),
      );
    }
    return this.#modules.get(specifier);
  }

  /**
   * Every public subpath of an installed package, as specifiers; `*` patterns expanded from disk.
   * @param {string} name
   * @returns {string[]}
   */
  packageSpecifiers(name) {
    const entry = this.#packageEntry(name);
    if (!entry) return [];
    if (entry.pkg.exports == null) return [name];
    return Object.entries(exportsMap(entry.pkg.exports))
      .filter(([key]) => key !== "./package.json")
      .flatMap(([key, target]) =>
        key.includes("*")
          ? patternMatches(entry.dir, typesTarget(target)).map((name) =>
              key.replace("*", () => name),
            )
          : [key],
      )
      .map((key) => (key === "." ? name : `${name}/${key.slice(2)}`));
  }
}
