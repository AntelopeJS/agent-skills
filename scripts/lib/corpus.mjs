import {
  existsSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { parseFrontmatter } from "./frontmatter.mjs";
import { fetchPackage, fetchRepoSkills } from "./packages.mjs";
import { parseJson } from "../../plugin/scripts/lib/json.mjs";
import { fieldOf, insidePackage } from "../../plugin/scripts/lib/safe-read.mjs";
import { isRecord, isText } from "../../plugin/scripts/lib/values.mjs";

/**
 * @typedef {object} Skill
 * @property {string} name
 * @property {string} description
 * @property {string} path
 * @property {string} dir
 * @property {unknown} source
 * @property {string} content
 */

/**
 * @typedef {object} SkillSource
 * @property {string} dir
 * @property {unknown} source
 */

/**
 * @typedef {object} CorpusOptions
 * @property {string} [project]
 * @property {string[]} [dirs]
 * @property {string[]} [packages]
 * @property {RepoSkill[]} [repoSkills]
 * @property {(spec: string) => Promise<string>} [fetch]
 * @property {(url: string) => Promise<string>} [fetchRepo]
 */

/**
 * A skill a GitHub repository keeps in its `.agents/skills` and never publishes.
 * @typedef {object} RepoSkill
 * @property {string} repo `owner/name`
 * @property {string} skill
 */

/**
 * @typedef {object} SyncedSkill
 * @property {string} target
 * @property {string} package
 */

const SKILL_FILE = "SKILL.md";
const SYNC_SCRIPT = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "plugin",
  "scripts",
  "sync-skills.mjs",
);

/**
 * The skill corpus an eval runs against: every SKILL.md of a project (found
 * the way the sync finds them), of explicit directories, or of npm packages.
 *
 * @param {string} path
 * @returns {boolean}
 */
function isDirectory(path) {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/**
 * @param {string} dir
 * @returns {string[]}
 */
function childDirs(dir) {
  return readdirSync(dir)
    .filter((entry) => !entry.startsWith(".") && entry !== "node_modules")
    .map((entry) => join(dir, entry))
    .filter(isDirectory);
}

/**
 * @param {string} dir
 * @param {number} [depth]
 * @param {string[]} [parents] The real paths above `dir`; a link back to one is not followed.
 * @returns {string[]}
 */
function skillDirsUnder(dir, depth = Infinity, parents = []) {
  if (!isDirectory(dir)) return [];
  if (existsSync(join(dir, SKILL_FILE))) return [dir];
  const real = realpathSync(dir);
  if (depth === 0 || parents.includes(real)) return [];
  return childDirs(dir).flatMap((child) =>
    skillDirsUnder(child, depth - 1, [...parents, real]),
  );
}

/**
 * @param {string} skillDir
 * @param {unknown} source
 * @returns {Skill}
 */
function readSkill(skillDir, source) {
  const path = join(skillDir, SKILL_FILE);
  const { data, body } = parseFrontmatter(readFileSync(path, "utf8"));
  const name = isText(data.name) && data.name ? data.name : basename(skillDir);
  const description = isText(data.description) ? data.description : "";
  return { name, description, path, dir: skillDir, source, content: body };
}

/**
 * @param {unknown} value
 * @returns {value is SyncedSkill}
 */
function isSyncedSkill(value) {
  return isRecord(value) && isText(value.target) && isText(value.package);
}

/**
 * @param {string} project
 * @returns {SkillSource[]}
 */
function projectSkillDirs(project) {
  const output = execFileSync(
    process.execPath,
    [SYNC_SCRIPT, "--list", "--json", "--target", "claude"],
    {
      cwd: project,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  const skills = fieldOf(parseJson(output), "skills");
  return (Array.isArray(skills) ? skills : [])
    .filter(isSyncedSkill)
    .map((skill) => ({
      dir: resolve(project, skill.target),
      source: skill.package,
    }));
}

/**
 * @param {string} dir
 * @returns {SkillSource[]}
 */
function packageSkillDirs(dir) {
  const pkg = parseJson(readFileSync(join(dir, "package.json"), "utf8"));
  const skills = fieldOf(fieldOf(pkg, "antelopeJs"), "skills");
  const declared = Array.isArray(skills) ? skills : [];
  const source = fieldOf(pkg, "name");
  return declared
    .filter(isText)
    .flatMap((rel) => skillDirsUnder(resolve(dir, rel), 1))
    .map((skillDir) => {
      if (!insidePackage(dir, join(skillDir, SKILL_FILE)))
        throw new Error(
          `${String(source)}: ${skillDir} leads outside the package.`,
        );
      return { dir: skillDir, source };
    });
}

/**
 * @param {CorpusOptions} options
 * @returns {Promise<SkillSource[]>}
 */
async function sourcesOf({
  project,
  dirs = [],
  packages = [],
  repoSkills = [],
  fetch = fetchPackage,
  fetchRepo = fetchRepoSkills,
}) {
  const repos = [...new Set(repoSkills.map((entry) => entry.repo))];
  const [fetched, repoDirs] = await Promise.all([
    Promise.all(packages.map((spec) => fetch(spec))),
    Promise.all(
      repos.map((repo) => fetchRepo(`https://github.com/${repo}.git`)),
    ),
  ]);
  return [
    ...dirs.flatMap((dir) =>
      skillDirsUnder(resolve(dir)).map((skillDir) => ({
        dir: skillDir,
        source: resolve(dir),
      })),
    ),
    ...(project ? projectSkillDirs(resolve(project)) : []),
    ...fetched.flatMap(packageSkillDirs),
    ...repoSkills.map(({ repo, skill }) => {
      const dir = join(repoDirs[repos.indexOf(repo)], skill);
      if (!existsSync(join(dir, SKILL_FILE)))
        throw new Error(`${repo} has no .agents/skills/${skill}/${SKILL_FILE}`);
      if (readSkill(dir, repo).name !== skill)
        throw new Error(`${repo} names .agents/skills/${skill} otherwise`);
      return { dir, source: repo };
    }),
  ];
}

/**
 * Loads the corpus from any mix of directories, a project, npm package specs
 * and repository skills, in that order. The first skill of a given name wins;
 * later ones land in `duplicates`, so explicit directories override what a
 * project installs.
 * @param {CorpusOptions} options
 * @returns {Promise<{ skills: Skill[], duplicates: Skill[] }>}
 */
export async function loadCorpus(options) {
  /** @type {Map<string, Skill>} */
  const skills = new Map();
  /** @type {Skill[]} */
  const duplicates = [];
  for (const { dir, source } of await sourcesOf(options)) {
    const skill = readSkill(dir, source);
    if (skills.has(skill.name)) duplicates.push(skill);
    else skills.set(skill.name, skill);
  }
  return { skills: [...skills.values()], duplicates };
}
