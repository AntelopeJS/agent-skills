import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
} from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { insidePackage } from "../../plugin/scripts/lib/safe-read.mjs";
import { isRecord, isText } from "../../plugin/scripts/lib/values.mjs";

const FETCH_TIMEOUT_MS = 90_000;
const MAX_BUFFER_BYTES = 16 * 1024 * 1024;
const execFileAsync = promisify(execFile);

/**
 * Fetches a published package (tarball only, no dependencies) into a local
 * cache, the way the interface resolver does, so an eval can read the skills
 * it ships without installing it.
 *
 * @returns {string}
 */
export function packageCacheRoot() {
  return (
    process.env.AJS_EVALS_CACHE ||
    join(homedir(), ".cache", "ajs-agent-skills-evals")
  );
}

/**
 * @param {string[]} args
 * @returns {Promise<unknown>}
 */
async function npmJson(args) {
  const { stdout } = await execFileAsync("npm", [...args, "--json"], {
    encoding: "utf8",
    timeout: FETCH_TIMEOUT_MS,
    maxBuffer: MAX_BUFFER_BYTES,
  });
  return JSON.parse(stdout || "null");
}

/**
 * @param {unknown} packed The JSON `npm pack` prints.
 * @param {string} spec
 * @returns {{ name: string, version: string, filename: string }}
 */
function packedFileOf(packed, spec) {
  const file = [packed].flat().at(-1);
  if (
    isRecord(file) &&
    isText(file.name) &&
    isText(file.version) &&
    isText(file.filename)
  )
    return { name: file.name, version: file.version, filename: file.filename };
  throw new Error(`npm pack gave no file for ${spec}`);
}

/**
 * Returns the extracted `package/` directory of `spec` (e.g. `@antelopejs/dms@latest`).
 * @param {string} spec
 * @param {string} [cacheRoot]
 * @returns {Promise<string>}
 */
export async function fetchPackage(spec, cacheRoot = packageCacheRoot()) {
  mkdirSync(cacheRoot, { recursive: true });
  const work = mkdtempSync(join(cacheRoot, ".fetch-"));
  try {
    const packed = await npmJson(["pack", spec, "--pack-destination", work]);
    const { name, version, filename } = packedFileOf(packed, spec);
    const dest = join(
      cacheRoot,
      name.replace(/^@/, "").replace(/\//g, "__"),
      version,
    );
    const dir = join(dest, "package");
    if (insidePackage(dest, join(dir, "package.json"))) return dir;
    await execFileAsync("tar", ["-xzf", join(work, filename), "-C", work]);
    if (!insidePackage(work, join(work, "package", "package.json")))
      throw new Error(`${name}@${version} has no package/package.json`);
    mkdirSync(dest, { recursive: true });
    if (!insidePackage(dest, join(dir, "package.json")))
      rmSync(dir, { recursive: true, force: true });
    try {
      renameSync(join(work, "package"), dir);
    } catch (error) {
      if (!insidePackage(dest, join(dir, "package.json"))) throw error;
    }
    return dir;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/**
 * @param {string[]} args
 * @returns {Promise<string>}
 */
async function git(args) {
  const { stdout } = await execFileAsync("git", args, {
    encoding: "utf8",
    timeout: FETCH_TIMEOUT_MS,
    maxBuffer: MAX_BUFFER_BYTES,
  });
  return stdout;
}

/**
 * Returns the `.agents/skills` directory of the git repository at `url`, as
 * its default branch holds it, fetched into the cache under that commit. A
 * repository keeps its contributor skills there and never publishes them.
 * @param {string} url
 * @param {string} [cacheRoot]
 * @returns {Promise<string>}
 */
export async function fetchRepoSkills(url, cacheRoot = packageCacheRoot()) {
  const commit = (await git(["ls-remote", url, "HEAD"])).split(/\s/)[0];
  if (!/^[0-9a-f]{40}$/.test(commit))
    throw new Error(`git ls-remote gave no HEAD commit for ${url}`);
  const dest = join(
    cacheRoot,
    "repos",
    url.replace(/^\w+:\/+/, "").replace(/[^\w.-]+/g, "__"),
    commit,
  );
  const dir = join(dest, "skills");
  if (existsSync(dir)) return dir;
  mkdirSync(dest, { recursive: true });
  const work = mkdtempSync(join(dest, ".fetch-"));
  try {
    await git(["init", "-q", work]);
    await git(["-C", work, "fetch", "-q", "--depth", "1", url, commit]);
    await git([
      "-C",
      work,
      "checkout",
      "-q",
      commit,
      "--",
      ".agents/skills",
    ]).catch((/** @type {unknown} */ error) => {
      throw new Error(`${url} has no .agents/skills at ${commit}`, {
        cause: error,
      });
    });
    try {
      renameSync(join(work, ".agents", "skills"), dir);
    } catch (error) {
      if (!existsSync(dir)) throw error;
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  return dir;
}
