import { randomUUID } from "node:crypto";
import { mkdirSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { isAbsolute, relative, sep } from "node:path";

import { isDirectorySafe, lstatSafe, readTextSafe } from "./safe-read.mjs";

const PLAIN_NAME_RE = /^[^.\p{Cc}/\\:][^\p{Cc}/\\:]*$/u;
const GIT_DIR = ".git";

/**
 * Whether `name` names one visible entry of a directory: no separator, colon,
 * control character or leading dot.
 * @param {string} name
 * @returns {boolean}
 */
export function isPlainName(name) {
  return PLAIN_NAME_RE.test(name);
}

/**
 * @param {string} project
 * @param {string} dir
 * @returns {boolean}
 */
function isProjectFolder(project, dir) {
  const from = relative(project, dir);
  const parts = from.toLowerCase().split(sep);
  return (
    from !== "" &&
    !isAbsolute(from) &&
    parts[0] !== ".." &&
    !parts.includes(GIT_DIR)
  );
}

/**
 * What `enterProjectDirectory` found: the real path of the directory it
 * entered, or the part it refused, or neither when the directory is missing.
 * @typedef {object} Entry
 * @property {string | null} dir
 * @property {string | null} refused
 */

/**
 * Makes `parts` under `project` the working directory. A part may be a link to
 * another folder of the project, `.git` excluded. The working directory stays
 * the checked folder when the path to it changes, so callers reach its entries
 * by bare name.
 * @param {string} project The real path of the project.
 * @param {string[]} parts
 * @param {boolean} create Whether to create the missing parts.
 * @returns {Entry}
 */
export function enterProjectDirectory(project, parts, create) {
  process.chdir(project);
  let dir = project;
  for (const [index, part] of parts.entries()) {
    const refused = parts.slice(0, index + 1).join("/");
    const st = lstatSafe(part);
    if (!st && !create) return { dir: null, refused: null };
    if (!st) mkdirSync(part, { recursive: true });
    if (st?.isSymbolicLink() && !isDirectorySafe(part))
      return { dir: null, refused };
    process.chdir(part);
    dir = realpathSync(".");
    if (!isProjectFolder(project, dir)) return { dir: null, refused };
  }
  return { dir, refused: null };
}

/**
 * Writes `content` to the file `name` of the working directory unless it holds
 * it already. Whatever carries that name is replaced, never written through.
 * @param {string} name
 * @param {string} content
 * @returns {void}
 */
export function replaceFile(name, content) {
  if (readTextSafe(name) === content) return;
  const temporary = `${name}.${randomUUID()}`;
  writeFileSync(temporary, content, { flag: "wx" });
  renameSync(temporary, name);
}
