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
 * @param {string} spec
 * @returns {Promise<string>}
 */
async function resolveVersion(spec) {
  const output = await npmJson(["view", spec, "version"]);
  const version = [output].flat().at(-1);
  if (!isText(version)) throw new Error(`npm view gave no version for ${spec}`);
  return version;
}

/**
 * @param {string} spec
 * @returns {string}
 */
function packageName(spec) {
  const at = spec.indexOf("@", 1);
  return at > 0 ? spec.slice(0, at) : spec;
}

/**
 * Returns the extracted `package/` directory of `spec` (e.g. `@antelopejs/dms@latest`).
 * @param {string} spec
 * @param {string} [cacheRoot]
 * @returns {Promise<string>}
 */
export async function fetchPackage(spec, cacheRoot = packageCacheRoot()) {
  const name = packageName(spec);
  const version = await resolveVersion(spec);
  const dest = join(
    cacheRoot,
    name.replace(/^@/, "").replace(/\//g, "__"),
    version,
  );
  const dir = join(dest, "package");
  if (existsSync(join(dir, "package.json"))) return dir;
  mkdirSync(dest, { recursive: true });
  const work = mkdtempSync(join(dest, ".fetch-"));
  try {
    const packed = await npmJson([
      "pack",
      `${name}@${version}`,
      "--pack-destination",
      work,
    ]);
    const packedFile = [packed].flat()[0];
    const filename = isRecord(packedFile) ? packedFile.filename : undefined;
    if (!isText(filename) || !filename)
      throw new Error(`npm pack gave no file for ${name}@${version}`);
    await execFileAsync("tar", ["-xzf", join(work, filename), "-C", work]);
    if (!existsSync(join(dir, "package.json")))
      rmSync(dir, { recursive: true, force: true });
    try {
      renameSync(join(work, "package"), dir);
    } catch (error) {
      if (!existsSync(join(dir, "package.json"))) throw error;
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  return dir;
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
    await git([
      "-C",
      work,
      "fetch",
      "-q",
      "--depth",
      "1",
      "--filter=blob:none",
      url,
      commit,
    ]);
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
