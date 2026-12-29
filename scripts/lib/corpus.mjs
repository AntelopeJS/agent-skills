import { existsSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { execFileSync } from "node:child_process";

import { parseFrontmatter } from "./frontmatter.mjs";
import { fetchPackage, fetchRepoSkills } from "./packages.mjs";
import { parseJson } from "../../plugin/scripts/lib/json.mjs";
import {
  fieldOf,
  insidePackage,
  isDirectorySafe,
} from "../../plugin/scripts/lib/safe-read.mjs";
import { isRecord, isText } from "../../plugin/scripts/lib/values.mjs";

/**
 * @typedef {object} Skill
 * @property {string} name
 * @property {string} description
 * @property {string} dir
 * @property {string} content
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
 */

const SKILL_FILE = "SKILL.md";
const SYNC_SCRIPT = join(
  import.meta.dirname,
  "..",
  "..",
  "plugin",
  "scripts",
  "sync-skills.mjs",
);

/**
 * @param {string} dir
 * @returns {string[]}
 */
function childDirs(dir) {
  return readdirSync(dir)
    .filter((entry) => !entry.startsWith(".") && entry !== "node_modules")
    .map((entry) => join(dir, entry))
    .filter(isDirectorySafe);
}

/**
 * @param {string} dir
 * @param {number} [depth]
 * @param {string[]} [parents] The real paths above `dir`; a link back to one is not followed.
 * @returns {string[]}
 */
function skillDirsUnder(dir, depth = Infinity, parents = []) {
  if (!isDirectorySafe(dir)) return [];
  if (existsSync(join(dir, SKILL_FILE))) return [dir];
  const real = realpathSync(dir);
  if (depth === 0 || parents.includes(real)) return [];
  return childDirs(dir).flatMap((child) =>
    skillDirsUnder(child, depth - 1, [...parents, real]),
  );
}

/**
 * @param {string} skillDir
 * @returns {Skill}
 */
function readSkill(skillDir) {
  const { data, body } = parseFrontmatter(
    readFileSync(join(skillDir, SKILL_FILE), "utf8"),
  );
  const name = isText(data.name) && data.name ? data.name : basename(skillDir);
  const description = isText(data.description) ? data.description : "";
  return { name, description, dir: skillDir, content: body };
}

/**
 * @param {unknown} value
 * @returns {value is SyncedSkill}
 */
function isSyncedSkill(value) {
  return isRecord(value) && isText(value.target);
}

/**
 * @param {string} project
 * @returns {string[]}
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
    .map((skill) => resolve(project, skill.target));
}

/**
 * @param {string} dir
 * @returns {string[]}
 */
function packageSkillDirs(dir) {
  const pkg = parseJson(readFileSync(join(dir, "package.json"), "utf8"));
  const skills = fieldOf(fieldOf(pkg, "antelopeJs"), "skills");
  const declared = Array.isArray(skills) ? skills : [];
  const name = fieldOf(pkg, "name");
  return declared
    .filter(isText)
    .flatMap((rel) => skillDirsUnder(resolve(dir, rel), 1))
    .map((skillDir) => {
      if (!insidePackage(dir, join(skillDir, SKILL_FILE)))
        throw new Error(
          `${String(name)}: ${skillDir} leads outside the package.`,
        );
      return skillDir;
    });
}

/**
 * @param {CorpusOptions} options
 * @returns {Promise<string[]>}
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
    ...dirs.flatMap((dir) => skillDirsUnder(resolve(dir))),
    ...(project ? projectSkillDirs(resolve(project)) : []),
    ...fetched.flatMap(packageSkillDirs),
    ...repoSkills.map(({ repo, skill }) => {
      const dir = join(repoDirs[repos.indexOf(repo)], skill);
      if (!existsSync(join(dir, SKILL_FILE)))
        throw new Error(`${repo} has no .agents/skills/${skill}/${SKILL_FILE}`);
      if (readSkill(dir).name !== skill)
        throw new Error(`${repo} names .agents/skills/${skill} otherwise`);
      return dir;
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
  for (const dir of await sourcesOf(options)) {
    const skill = readSkill(dir);
    if (skills.has(skill.name)) duplicates.push(skill);
    else skills.set(skill.name, skill);
  }
  return { skills: [...skills.values()], duplicates };
}
