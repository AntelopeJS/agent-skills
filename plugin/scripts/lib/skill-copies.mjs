import { createHash, randomUUID } from "node:crypto";
import {
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import { moduleCacheDir } from "./module-cache.mjs";
import {
  insidePackage,
  isDirectorySafe,
  readTextSafe,
  readdirSafe,
} from "./safe-read.mjs";
import { compareText } from "./values.mjs";

/** The folder of a skills directory that holds the copies. */
export const COPIES_DIR = ".ajs-copies";
const COPY_NAME_RE = /^[0-9a-f]{16}$/;
const COPY_NAME_LENGTH = 16;
const MOUNTS_FILE = "/proc/self/mountinfo";
const MOUNT_POINT_FIELD = 4;
const OCTAL = 8;

/**
 * @returns {string[]}
 */
function mountPoints() {
  return readTextSafe(MOUNTS_FILE)
    .split("\n")
    .filter(Boolean)
    .map((line) =>
      line
        .split(" ")
        [MOUNT_POINT_FIELD].replace(/\\[0-7]{3}/g, (escape) =>
          String.fromCharCode(Number.parseInt(escape.slice(1), OCTAL)),
        ),
    );
}

/**
 * Whether a link from `dir` to `skillDir` can break outside this container: the
 * skill is in the module cache of `project`, or below a mount that `dir` is not
 * below, such as a `node_modules` that is a Docker volume.
 * @param {string} project
 * @param {string} dir The real path of the skills directory.
 * @param {string} skillDir
 * @returns {boolean}
 */
export function needsCopy(project, dir, skillDir) {
  return (
    insidePackage(moduleCacheDir(project), skillDir) ||
    mountPoints().some(
      (mount) =>
        skillDir.startsWith(`${mount}/`) && !dir.startsWith(`${mount}/`),
    )
  );
}

/**
 * @typedef {object} CopiedFile
 * @property {string} path The path from the skill directory.
 * @property {Buffer} content
 * @property {number} mode
 */

/**
 * The files of a skill, and the name its copy has: a digest of them.
 * @typedef {object} SkillCopy
 * @property {string} name
 * @property {CopiedFile[]} files
 */

/**
 * The files under `dir`. A link is followed while it stays inside `boundary`
 * and does not lead back to a folder being read.
 * @param {string} boundary
 * @param {string} dir
 * @param {string} [from] The path of `dir` from the skill directory.
 * @param {string[]} [open] The real paths of the folders being read.
 * @returns {CopiedFile[]}
 */
function filesIn(boundary, dir, from = "", open = []) {
  const real = realpathSync(dir);
  if (open.includes(real)) return [];
  return readdirSafe(dir)
    .sort(compareText)
    .flatMap((entry) => {
      const source = join(dir, entry);
      const path = join(from, entry);
      if (!insidePackage(boundary, source)) return [];
      if (isDirectorySafe(source))
        return filesIn(boundary, source, path, [...open, real]);
      const { mode } = statSync(source);
      return [{ path, content: readFileSync(source), mode: mode & 0o777 }];
    });
}

/**
 * Reads the skill at `skillDir`, without what it links to outside `boundary`.
 * @param {string} boundary
 * @param {string} skillDir
 * @returns {SkillCopy}
 */
export function readSkillCopy(boundary, skillDir) {
  const files = filesIn(boundary, skillDir);
  const digest = createHash("sha256");
  for (const { path, content } of files)
    digest.update(JSON.stringify([path, content.length])).update(content);
  return { name: digest.digest("hex").slice(0, COPY_NAME_LENGTH), files };
}

/**
 * Writes a copy to the working directory's copies, unless they hold it intact.
 * It appears whole, so a sync that runs at the same time never links half of one.
 * @param {SkillCopy} copy
 * @returns {void}
 */
export function writeSkillCopy({ name, files }) {
  const place = join(COPIES_DIR, name);
  const isIntact = () =>
    isDirectorySafe(place) && readSkillCopy(place, place).name === name;
  if (isIntact()) return;
  const temporary = `${place}.${randomUUID()}`;
  for (const { path, content, mode } of files) {
    const file = join(temporary, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content, { mode });
  }
  rmSync(place, { recursive: true, force: true });
  try {
    renameSync(temporary, place);
  } catch (error) {
    rmSync(temporary, { recursive: true, force: true });
    if (!isIntact()) throw error;
  }
}

/**
 * Removes the copies of the working directory that `used` does not name.
 * @param {Set<string>} used
 * @returns {void}
 */
export function pruneSkillCopies(used) {
  for (const name of readdirSafe(COPIES_DIR))
    if (COPY_NAME_RE.test(name) && !used.has(name))
      rmSync(join(COPIES_DIR, name), { recursive: true, force: true });
}
