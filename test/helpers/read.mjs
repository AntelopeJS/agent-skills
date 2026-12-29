import { readFileSync, readdirSync } from "node:fs";

/**
 * @param {string} path
 * @returns {string}
 */
export function readText(path) {
  return readFileSync(path, "utf8");
}

/**
 * @param {string} path
 * @returns {string[]}
 */
export function listDir(path) {
  return readdirSync(path);
}
