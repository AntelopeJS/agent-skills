import { readlinkSync, symlinkSync, unlinkSync } from "node:fs";
import { relative, resolve } from "node:path";

import { fieldOf, lstatSafe } from "./safe-read.mjs";

/**
 * @param {string} name
 * @param {string} dir The real path of the directory holding `name`.
 * @param {string} target
 * @returns {boolean}
 */
export function symlinkPointsTo(name, dir, target) {
  if (!lstatSafe(name)?.isSymbolicLink()) return false;
  try {
    return resolve(dir, readlinkSync(name)) === resolve(target);
  } catch {
    return false;
  }
}

/**
 * @param {string} name
 */
export function removeLinkIfPresent(name) {
  try {
    unlinkSync(name);
  } catch (error) {
    if (fieldOf(error, "code") !== "ENOENT") throw error;
  }
}

/**
 * @param {string} name
 * @param {string} dir The real path of the directory holding `name`.
 * @param {string} target
 */
export function ensureLink(name, dir, target) {
  try {
    symlinkSync(relative(dir, target), name);
  } catch (error) {
    if (!symlinkPointsTo(name, dir, target)) throw error;
  }
}
