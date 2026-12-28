import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  symlinkSync,
} from "node:fs";
import { delimiter, join } from "node:path";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

import { fetchPackage, fetchRepoSkills } from "../scripts/lib/packages.mjs";
import { link, makeTempDir, removeDir, writeFile } from "./helpers.mjs";

/** @type {string} */
let root;
/** @type {string | undefined} */
let path;

beforeEach(() => {
  root = makeTempDir();
  path = process.env.PATH;
  const npm = join(root, "bin", "npm");
  writeFile(
    npm,
    [
      "#!/bin/sh",
      'dest="$4"',
      'src=$(mktemp -d "$dest/src.XXXXXX")',
      'mkdir "$src/package"',
      'echo \'{"name":"@acme/kit","version":"1.0.0"}\' > "$src/package/package.json"',
      'tar -czf "$dest/acme-kit-1.0.0.tgz" -C "$src" package',
      'rm -rf "$src"',
      'echo \'[{"name":"@acme/kit","version":"1.0.0","filename":"acme-kit-1.0.0.tgz"}]\'',
    ].join("\n"),
  );
  chmodSync(npm, 0o755);
  process.env.PATH = `${join(root, "bin")}${delimiter}${path}`;
});

afterEach(() => {
  process.env.PATH = path;
  removeDir(root);
});

void test("two specs of the same version fetched together share one extracted copy", async () => {
  const cache = join(root, "cache");

  const dirs = await Promise.all([
    fetchPackage("@acme/kit@latest", cache),
    fetchPackage("@acme/kit@1.0.0", cache),
  ]);

  assert.deepEqual(dirs, [
    join(cache, "acme__kit", "1.0.0", "package"),
    join(cache, "acme__kit", "1.0.0", "package"),
  ]);
  assert.ok(existsSync(join(dirs[0], "package.json")));
});

void test("replaces a partial copy left by an interrupted extraction", async () => {
  const cache = join(root, "cache");
  const dir = join(cache, "acme__kit", "1.0.0", "package");
  writeFile(join(dir, "README.md"), "partial\n");

  const fetched = await fetchPackage("@acme/kit@latest", cache);

  assert.equal(fetched, dir);
  assert.ok(existsSync(join(dir, "package.json")));
  assert.ok(!existsSync(join(dir, "README.md")));
});

/**
 * Makes the fake npm serve an archive whose `package` folder is a link.
 * @param {string} target
 */
function serveLinkedPackage(target) {
  const archive = join(root, "linked");
  mkdirSync(archive);
  symlinkSync(target, join(archive, "package"));
  execFileSync("tar", [
    "-czf",
    join(root, "linked.tgz"),
    "-C",
    archive,
    "package",
  ]);
  writeFile(
    join(root, "bin", "npm"),
    [
      "#!/bin/sh",
      `cp "${join(root, "linked.tgz")}" "$4/acme-kit-1.0.0.tgz"`,
      'echo \'[{"name":"@acme/kit","version":"1.0.0","filename":"acme-kit-1.0.0.tgz"}]\'',
    ].join("\n"),
  );
}

void test("refuses an archive whose package folder is a link (a check that follows the link fails)", async () => {
  const cache = join(root, "cache");
  writeFile(join(root, "outside", "package.json"), "{}");
  serveLinkedPackage(join(root, "outside"));

  await assert.rejects(
    fetchPackage("@acme/kit@latest", cache),
    /@acme\/kit@1\.0\.0 has no package\/package\.json/,
  );
});

void test("replaces a cached package folder that is a link out of the cache (a check that follows the link fails)", async () => {
  const cache = join(root, "cache");
  const dir = join(cache, "acme__kit", "1.0.0", "package");
  const outside = join(root, "outside");
  writeFile(join(outside, "package.json"), "{}");
  link(outside, dir);

  const fetched = await fetchPackage("@acme/kit@latest", cache);

  assert.equal(fetched, dir);
  assert.ok(lstatSync(dir).isDirectory());
  assert.ok(existsSync(join(outside, "package.json")));
});

/**
 * @param {string} repo
 * @param {string} skill
 */
function commitSkill(repo, skill) {
  writeFile(join(repo, ".agents", "skills", skill, "SKILL.md"), `${skill}\n`);
  execFileSync("git", ["-C", repo, "add", "-A"]);
  execFileSync("git", [
    "-C",
    repo,
    "-c",
    "user.name=t",
    "-c",
    "user.email=t@t",
    "commit",
    "-qm",
    skill,
  ]);
}

void test("fetches the repository skills of the current default-branch commit, apart from older ones", async () => {
  const repo = join(root, "repo");
  execFileSync("git", ["init", "-q", repo]);
  const url = pathToFileURL(repo).href;
  const cache = join(root, "cache");
  commitSkill(repo, "verify-first");
  const first = await fetchRepoSkills(url, cache);
  commitSkill(repo, "verify-second");

  const second = await fetchRepoSkills(url, cache);

  assert.notEqual(second, first);
  assert.ok(existsSync(join(second, "verify-second", "SKILL.md")));
  assert.ok(!existsSync(join(first, "verify-second")));
});

void test("downloads the repository skills with the commit, not file by file at the checkout", async () => {
  const repo = join(root, "repo");
  execFileSync("git", ["init", "-q", repo]);
  execFileSync("git", ["-C", repo, "config", "uploadpack.allowFilter", "true"]);
  commitSkill(repo, "verify-first");
  process.env.GIT_NO_LAZY_FETCH = "1";
  try {
    const skills = await fetchRepoSkills(
      pathToFileURL(repo).href,
      join(root, "cache"),
    );

    assert.ok(existsSync(join(skills, "verify-first", "SKILL.md")));
  } finally {
    delete process.env.GIT_NO_LAZY_FETCH;
  }
});

void test("names the repository when it keeps no .agents/skills", async () => {
  const repo = join(root, "bare");
  execFileSync("git", ["init", "-q", repo]);
  writeFile(join(repo, "README.md"), "none\n");
  execFileSync("git", ["-C", repo, "add", "-A"]);
  execFileSync("git", [
    "-C",
    repo,
    "-c",
    "user.name=t",
    "-c",
    "user.email=t@t",
    "commit",
    "-qm",
    "none",
  ]);
  const url = pathToFileURL(repo).href;

  await assert.rejects(
    fetchRepoSkills(url, join(root, "cache")),
    (error) =>
      error instanceof Error &&
      error.message.startsWith(`${url} has no .agents/skills at `),
  );
});
