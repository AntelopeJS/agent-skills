import { existsSync } from "node:fs";
import { join, relative, sep } from "node:path";

import {
  fieldOf,
  isDirectorySafe,
  readJsonSafe,
  readTextSafe,
  readdirSafe,
} from "./safe-read.mjs";
import { isText } from "./values.mjs";

const WORKSPACE_FILE = "pnpm-workspace.yaml";
const RECURSIVE_GLOB_DEPTH = 3;
/** @type {Record<string, string>} */
const GLOB_SOURCES = {
  "/**": "(?:/.*)?",
  "**/": "(?:.*/)?",
  "**": ".*",
  "*": "[^/]*",
};

/**
 * The directories a repository root declares as workspace packages, through
 * its pnpm-workspace.yaml or the `workspaces` of its package.json.
 *
 * @param {string} dir
 * @returns {boolean}
 */
export function declaresWorkspaces(dir) {
  if (existsSync(join(dir, WORKSPACE_FILE))) return true;
  return Boolean(
    fieldOf(readJsonSafe(join(dir, "package.json")), "workspaces"),
  );
}

/**
 * The entries of the `packages` list, written as lines or between brackets.
 * @param {string} root
 * @returns {string[]}
 */
function pnpmWorkspaceGlobs(root) {
  const text = readTextSafe(join(root, WORKSPACE_FILE));
  const inline = text.match(/^packages:\s*\[([^\]]*)\]/m);
  if (inline)
    return inline[1]
      .split(",")
      .map((item) => item.trim().replace(/^(["'])(.*)\1$/, "$2"))
      .filter(Boolean);
  const lines = text.split("\n");
  const start = lines.findIndex((line) => /^packages:\s*(#.*)?$/.test(line));
  if (start < 0) return [];
  /** @type {string[]} */
  const globs = [];
  for (const line of lines.slice(start + 1)) {
    if (/^\s*(#.*)?$/.test(line)) continue;
    const match = line.match(/^\s*-\s*["']?([^"'#]+?)["']?\s*(#.*)?$/);
    if (!match) break;
    globs.push(match[1]);
  }
  return globs;
}

/**
 * @param {string} root
 * @returns {string[]}
 */
function packageJsonWorkspaceGlobs(root) {
  const workspaces = fieldOf(
    readJsonSafe(join(root, "package.json")),
    "workspaces",
  );
  const globs = Array.isArray(workspaces)
    ? workspaces
    : fieldOf(workspaces, "packages");
  return Array.isArray(globs) ? globs.filter(isText) : [];
}

/**
 * @param {string} dir
 * @returns {string[]}
 */
function childDirs(dir) {
  return readdirSafe(dir)
    .filter((entry) => !entry.startsWith(".") && entry !== "node_modules")
    .map((entry) => join(dir, entry))
    .filter(isDirectorySafe);
}

/**
 * @param {string} dir
 * @param {number} depth
 * @returns {string[]}
 */
function descendantDirs(dir, depth) {
  if (depth === 0) return [];
  return childDirs(dir).flatMap((child) => [
    child,
    ...descendantDirs(child, depth - 1),
  ]);
}

/**
 * @param {string} glob
 * @returns {RegExp}
 */
function globPattern(glob) {
  const source = glob
    .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\/\*\*|\*\*\/|\*\*|\*/g, (stars) => GLOB_SOURCES[stars]);
  return new RegExp(`^${source}$`);
}

/**
 * The folders a glob names, `*` matching inside a path segment and `**` any
 * number of them. A `**` is followed three folders deep.
 * @param {string} root
 * @param {string} glob
 * @returns {string[]}
 */
function expandWorkspaceGlob(root, glob) {
  const segments = glob.split("/");
  const fixed = segments.findIndex((segment) => segment.includes("*"));
  if (fixed < 0) return [join(root, glob)];
  const base = join(root, ...segments.slice(0, fixed));
  const depth =
    segments.length -
    fixed +
    (glob.includes("**") ? RECURSIVE_GLOB_DEPTH - 1 : 0);
  const pattern = globPattern(glob);
  return [base, ...descendantDirs(base, depth)].filter((dir) =>
    pattern.test(pathFrom(root, dir)),
  );
}

/**
 * @param {string} root
 * @param {string} dir
 * @returns {string} The path of `dir` from `root`, with forward slashes.
 */
function pathFrom(root, dir) {
  return relative(root, dir).split(sep).join("/");
}

/**
 * @param {string} root
 * @returns {string[]}
 */
export function workspacePackageDirs(root) {
  const globs = [
    ...pnpmWorkspaceGlobs(root),
    ...packageJsonWorkspaceGlobs(root),
  ].map((glob) => glob.replace(/^(!?)\.\//, "$1").replace(/\/$/, ""));
  const excluded = globs
    .filter((glob) => glob.startsWith("!"))
    .map((glob) => globPattern(glob.slice(1)));
  return globs
    .filter((glob) => !glob.startsWith("!"))
    .flatMap((glob) => expandWorkspaceGlob(root, glob))
    .filter(
      (dir) => !excluded.some((pattern) => pattern.test(pathFrom(root, dir))),
    );
}
