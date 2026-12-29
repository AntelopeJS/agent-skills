#!/usr/bin/env node
import {
  existsSync,
  symlinkSync,
  unlinkSync,
  readlinkSync,
  realpathSync,
} from "node:fs";
import { join, relative, resolve } from "node:path";

import {
  enterProjectDirectory,
  isPlainName,
  replaceFile,
} from "./lib/project-directory.mjs";
import {
  fieldOf,
  insidePackage,
  isDirectorySafe,
  lstatSafe,
  readJsonSafe,
  readTextSafe,
  readdirSafe,
} from "./lib/safe-read.mjs";
import { compareText, isText, textIfTruthy } from "./lib/values.mjs";
import { moduleCacheDir } from "./lib/module-cache.mjs";
import {
  COPIES_DIR,
  pruneSkillCopies,
  readSkillCopy,
  writeSkillCopy,
} from "./lib/skill-copies.mjs";
import { candidatePackages } from "./lib/skill-packages.mjs";
import { USAGE_EXIT_CODE, readOptions } from "./lib/sync-options.mjs";

/**
 * @typedef {object} Target
 * @property {string} name
 * @property {string} label
 * @property {string[]} parts The directory's path from the project.
 */

/**
 * @typedef {object} SkillInfo
 * @property {string} target
 * @property {string} package
 * @property {string | null} version
 * @property {string} origin
 * @property {string} skill
 */

/**
 * @typedef {object} SyncState
 * @property {Target} target
 * @property {string} dir The real path of the target directory, which is the working directory.
 * @property {Map<string, SkillInfo>} desired
 * @property {Set<string>} managed
 * @property {Set<string>} copies The names of the copies the entries lead to.
 * @property {string[]} removed
 * @property {string[]} warnings
 */

/**
 * @typedef {object} TargetResult
 * @property {string} target
 * @property {string} dir
 * @property {string[]} added
 * @property {string[]} removed
 * @property {string[]} kept
 * @property {Map<string, string>} statuses
 */

/**
 * @typedef {SkillInfo & { name: string, status: Record<string, string | undefined> }} ListedSkill
 */

/**
 * @typedef {object} Clash
 * @property {string} entry
 * @property {Pick<SkillInfo, "package" | "target">} first
 * @property {Pick<SkillInfo, "package" | "target">} second
 */

/**
 * @typedef {object} Discovery
 * @property {Map<string, SkillInfo>} skills
 * @property {Clash[]} clashes
 */

/**
 * @typedef {object} SyncResult
 * @property {Omit<TargetResult, "statuses">[]} targets
 * @property {string[]} warnings
 * @property {ListedSkill[]} skills
 */

const options = readOptions();
const LIST = options.list;
const QUIET = options.quiet;
const JSON_OUT = options.json;
const DRY_RUN = options["dry-run"] || LIST;

const cwd = realpathSync(process.cwd());
const MANIFEST_FILE = ".ajs-managed.json";
const GITIGNORE_FILE = ".gitignore";
const GITIGNORE_HEADER =
  "# Managed by the antelopejs agent skills sync — do not edit.";
const TARGET_FLAG = "--target";
const ALL_TARGETS = "all";
const CLASH_EXIT_CODE = 1;
const DMS_PACKAGE = "@antelopejs/dms";
const DMS_MARKER_SKILL = "dms-pages";
/** @type {Record<string, Target>} */
const TARGETS = {
  claude: {
    name: "claude",
    label: ".claude/skills",
    parts: [".claude", "skills"],
  },
  codex: {
    name: "codex",
    label: ".agents/skills",
    parts: [".agents", "skills"],
  },
};
const CONFIG_VARIANTS = [
  "antelope.config.ts",
  "antelope.config.js",
  "antelope.config.mjs",
  "antelope.config.cjs",
  "antelope.config.json",
];
const CORE_PACKAGE = "@antelopejs/core";
const DEPENDENCY_FIELDS = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
];
const STATUS = { linked: "linked", added: "added", skipped: "skipped" };

/**
 * Sync package-shipped agent skills into the current project.
 *
 * A package ships skills by declaring `antelopeJs.skills` in its package.json:
 * an array of directories (relative to the package root) whose subdirectories
 * each contain a SKILL.md. A directory or a skill that leads out of its package
 * through a link is skipped. Every other declared skill is linked, as a RELATIVE
 * symlink named after its skill directory, into each target:
 *   claude — `.claude/skills/` (Claude Code)
 *   codex  — `.agents/skills/` (OpenAI Codex)
 * The link of a skill in `.antelope/cache` leads to a copy in the target's
 * `.ajs-copies`: the cache can be a Docker volume, which the host cannot read.
 *
 * The entry is named `<skill-dir-name>` when that is the package's short name
 * (its name after the last `/`) or starts with `<module-short-name>-`, else
 * `<module-short-name>-<skill-dir-name>`. When two packages produce one entry
 * name the script prints an error for each clash, syncs nothing and exits 1.
 *
 * A directory is an AntelopeJS project when it holds `antelope.config.*`, or
 * when its package.json depends on `@antelopejs/core` (embedded runtime, e.g.
 * the AdonisJS template). Anywhere else the script exits 0 and does nothing.
 *
 * Only entries the script created are ever touched: each target directory
 * tracks them in its own `.ajs-managed.json`, and a generated block in its
 * `.gitignore` keeps them out of git. Managed entries whose package or skill
 * disappeared are pruned. A target directory may be a link to another folder of
 * the project; the script leaves any other link alone, says why and still exits 0.
 *
 * @param {string} msg
 */
function log(msg) {
  if (!QUIET && !JSON_OUT) console.log(msg);
}

/**
 * @param {string} msg
 */
function warn(msg) {
  if (!QUIET) process.stderr.write(`warning: ${msg}\n`);
}

/**
 * Records why something was left alone, and prints it even with `--quiet`.
 * @param {string} reason
 * @param {string[]} warnings
 */
function refuse(reason, warnings) {
  warnings.push(reason);
  if (QUIET) process.stderr.write(`warning: ${reason}\n`);
}

/**
 * @returns {Target[]}
 */
function selectedTargets() {
  const value = options.target;
  if (value === ALL_TARGETS) return Object.values(TARGETS);
  if (Object.hasOwn(TARGETS, value)) return [TARGETS[value]];
  process.stderr.write(
    `error: ${TARGET_FLAG} expects one of ${[...Object.keys(TARGETS), ALL_TARGETS].join(", ")}.\n`,
  );
  process.exit(USAGE_EXIT_CODE);
}

/**
 * @param {unknown} pkg
 * @returns {boolean}
 */
function dependsOnCore(pkg) {
  return DEPENDENCY_FIELDS.some((field) =>
    Boolean(fieldOf(fieldOf(pkg, field), CORE_PACKAGE)),
  );
}

/**
 * @param {string} dir
 * @returns {boolean}
 */
function isAntelopeProject(dir) {
  if (CONFIG_VARIANTS.some((f) => existsSync(join(dir, f)))) return true;
  return dependsOnCore(readJsonSafe(join(dir, "package.json")));
}

/**
 * @param {string[]} warnings
 * @returns {Discovery}
 */
function discoverSkills(warnings) {
  /** @type {Map<string, SkillInfo>} */
  const skills = new Map();
  /** @type {Clash[]} */
  const clashes = [];
  const sources = candidatePackages(cwd, (message) => warnings.push(message));
  for (const source of sources)
    collectPackageSkills(source, { skills, clashes }, warnings);
  if (shipsNoDmsSkills(sources))
    warnings.push(`update ${DMS_PACKAGE} to get the DMS skills`);
  return { skills, clashes };
}

/**
 * @param {import("./lib/skill-packages.mjs").OriginSkillPackage[]} sources
 * @returns {boolean}
 */
function shipsNoDmsSkills(sources) {
  const dms = sources.find((source) => source.name === DMS_PACKAGE);
  return (
    dms !== undefined &&
    !dms.skillDirs.some((dir) =>
      existsSync(join(dir, DMS_MARKER_SKILL, "SKILL.md")),
    )
  );
}

/**
 * @param {string} moduleShort
 * @param {string} sub
 * @returns {string}
 */
function entryNameOf(moduleShort, sub) {
  return sub === moduleShort || sub.startsWith(`${moduleShort}-`)
    ? sub
    : `${moduleShort}-${sub}`;
}

/**
 * @param {string} skillDir
 * @param {string} fallback
 * @returns {string}
 */
function skillName(skillDir, fallback) {
  const frontmatter = readTextSafe(join(skillDir, "SKILL.md")).match(
    /^---\r?\n([\s\S]*?)\r?\n---/,
  );
  const name = frontmatter?.[1].match(/^name:\s*["']?([^"'\r\n]+?)["']?\s*$/m);
  return name ? name[1] : fallback;
}

/**
 * @param {import("./lib/skill-packages.mjs").OriginSkillPackage} source
 * @param {Discovery} discovery
 * @param {string[]} warnings
 */
function collectPackageSkills(source, { skills, clashes }, warnings) {
  const { name: pkgName, version, dir: pkgDir, skillDirs, origin } = source;
  const moduleShort = pkgName.slice(pkgName.lastIndexOf("/") + 1);
  for (const dir of skillDirs) {
    for (const sub of readdirSafe(dir)) {
      const skillDir = join(dir, sub);
      if (!isDirectorySafe(skillDir) || !existsSync(join(skillDir, "SKILL.md")))
        continue;
      if (
        !insidePackage(pkgDir, skillDir) ||
        !insidePackage(pkgDir, join(skillDir, "SKILL.md"))
      ) {
        refuse(
          `${pkgName}: skill '${sub}' leads outside the package — skipped.`,
          warnings,
        );
        continue;
      }
      const entryName = entryNameOf(moduleShort, sub);
      if (!isPlainName(entryName)) {
        refuse(
          `${JSON.stringify(entryName)}: not a plain entry name — skipped.`,
          warnings,
        );
        continue;
      }
      const existing = skills.get(entryName);
      if (existing && existing.package !== pkgName)
        clashes.push({
          entry: entryName,
          first: existing,
          second: { package: pkgName, target: skillDir },
        });
      if (existing) continue;
      const skill = skillName(skillDir, sub);
      skills.set(entryName, {
        target: skillDir,
        package: pkgName,
        version,
        origin,
        skill,
      });
    }
  }
}

/**
 * @param {Target} target
 * @param {string[]} warnings
 * @returns {string[]}
 */
function loadManifest(target, warnings) {
  const entries = fieldOf(readJsonSafe(MANIFEST_FILE), "entries");
  const names = Array.isArray(entries) ? entries.filter(isText) : [];
  const plain = names.filter(isPlainName);
  if (plain.length < names.length)
    refuse(
      `${target.label}/${MANIFEST_FILE}: ignored ${names.length - plain.length} entries that are not plain names.`,
      warnings,
    );
  return plain;
}

/**
 * @param {Iterable<string>} entries
 */
function saveManifest(entries) {
  replaceFile(
    MANIFEST_FILE,
    `${JSON.stringify({ entries: [...entries].sort(compareText) }, null, 2)}\n`,
  );
}

/**
 * Lists the entries under the sync's header. The lines above the header are
 * the user's and stay; a file that holds some is theirs to commit, so it does
 * not ignore itself.
 * @param {Iterable<string>} entries
 */
function writeGitignore(entries) {
  const [own] = readTextSafe(GITIGNORE_FILE).split(GITIGNORE_HEADER);
  const lines = [
    GITIGNORE_HEADER,
    ...(own ? [] : [GITIGNORE_FILE]),
    MANIFEST_FILE,
    ...(existsSync(COPIES_DIR) ? [COPIES_DIR] : []),
    ...[...entries].sort(compareText),
  ];
  const gap = own && !own.endsWith("\n") ? "\n" : "";
  replaceFile(GITIGNORE_FILE, `${own}${gap}${lines.join("\n")}\n`);
}

/**
 * @param {string} name
 * @param {string} dir The real path of the directory holding `name`.
 * @param {string} target
 * @returns {boolean}
 */
function symlinkPointsTo(name, dir, target) {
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
function removeLinkIfPresent(name) {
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
function ensureLink(name, dir, target) {
  try {
    symlinkSync(relative(dir, target), name);
  } catch (error) {
    if (!symlinkPointsTo(name, dir, target)) throw error;
  }
}

/**
 * Drops managed entries that are no longer desired. A managed entry the user
 * replaced with a real file or directory becomes theirs and leaves the manifest.
 * @param {SyncState} state
 */
function pruneManaged(state) {
  const { desired, managed, removed, warnings } = state;
  for (const name of managed) {
    const wanted = desired.has(name);
    const st = lstatSafe(name);
    if (wanted && st?.isSymbolicLink()) continue;
    if (st && !st.isSymbolicLink()) {
      if (!wanted)
        warnings.push(
          `${name}: managed entry is no longer a symlink — left in place, dropped from manifest.`,
        );
      managed.delete(name);
      continue;
    }
    if (wanted) continue;
    if (st && !DRY_RUN) removeLinkIfPresent(name);
    if (st) removed.push(name);
    managed.delete(name);
  }
}

/**
 * Links a skill, or its copy when it is in the module cache. A link that
 * already leads there is taken as managed, whoever made it: a sync stopped
 * before it wrote its manifest leaves such links.
 * @param {string} name
 * @param {string} skillDir
 * @param {SyncState} state
 * @returns {string}
 */
function linkSkill(name, skillDir, state) {
  const { target, dir } = state;
  const cache = moduleCacheDir(cwd);
  const copy = insidePackage(cache, skillDir)
    ? readSkillCopy(cache, skillDir)
    : null;
  const source = copy ? join(dir, COPIES_DIR, copy.name) : skillDir;
  const st = lstatSafe(name);
  const linked = symlinkPointsTo(name, dir, source);
  if (st && !linked && !state.managed.has(name)) {
    state.warnings.push(
      `${name}: already exists in ${target.label} and is not managed — skipped.`,
    );
    return STATUS.skipped;
  }
  state.managed.add(name);
  if (copy) state.copies.add(copy.name);
  if (copy && !DRY_RUN) writeSkillCopy(copy);
  if (linked) return STATUS.linked;
  if (!DRY_RUN) {
    if (st) removeLinkIfPresent(name);
    ensureLink(name, dir, source);
  }
  return STATUS.added;
}

/**
 * @param {Set<string>} managed
 */
function persist(managed) {
  if (DRY_RUN || (managed.size === 0 && !existsSync(MANIFEST_FILE))) return;
  saveManifest(managed);
  writeGitignore(managed);
}

/**
 * @param {Target} target
 * @param {Map<string, string>} statuses
 * @param {string[]} removed
 * @returns {TargetResult}
 */
function targetResult(target, statuses, removed) {
  /** @param {string} status */
  const named = (status) =>
    [...statuses].filter(([, s]) => s === status).map(([name]) => name);
  return {
    target: target.name,
    dir: target.label,
    added: named(STATUS.added),
    removed,
    kept: named(STATUS.linked),
    statuses,
  };
}

/**
 * Enters the target directory. Its own files and its copies folder must not be links.
 * @param {Target} target
 * @param {boolean} create
 * @returns {{ dir: string | null, refusal: string | null }}
 */
function enterTarget(target, create) {
  const { dir, refused } = enterProjectDirectory(cwd, target.parts, create);
  if (refused !== null)
    return {
      dir: null,
      refusal: `${refused} must lead to a folder inside the project and outside .git`,
    };
  if (dir === null) return { dir, refusal: null };
  const irregular = [MANIFEST_FILE, GITIGNORE_FILE].find(
    (name) => lstatSafe(name)?.isFile() === false,
  );
  if (irregular !== undefined)
    return {
      dir: null,
      refusal: `${target.label}/${irregular} is not a regular file`,
    };
  return lstatSafe(COPIES_DIR)?.isDirectory() === false
    ? {
        dir: null,
        refusal: `${target.label}/${COPIES_DIR} is not a regular folder`,
      }
    : { dir, refusal: null };
}

/**
 * @param {Target} target
 * @param {Map<string, SkillInfo>} desired
 * @param {string[]} warnings
 * @returns {TargetResult}
 */
function syncTarget(target, desired, warnings) {
  const { dir, refusal } = enterTarget(target, !DRY_RUN && desired.size > 0);
  if (refusal !== null)
    refuse(`${target.label}: not synced, ${refusal}.`, warnings);
  if (dir === null) {
    const status = refusal === null ? STATUS.added : STATUS.skipped;
    return targetResult(
      target,
      new Map([...desired.keys()].map((name) => [name, status])),
      [],
    );
  }
  /** @type {SyncState} */
  const state = {
    target,
    dir,
    desired,
    managed: new Set(loadManifest(target, warnings)),
    copies: new Set(),
    removed: [],
    warnings,
  };
  pruneManaged(state);
  const statuses = new Map(
    [...desired].map(([name, info]) => [
      name,
      linkSkill(name, info.target, state),
    ]),
  );
  if (!DRY_RUN) pruneSkillCopies(state.copies);
  persist(state.managed);
  return targetResult(target, statuses, state.removed);
}

/**
 * @param {Clash[]} clashes
 */
function failOnClashes(clashes) {
  if (clashes.length === 0) return;
  for (const { entry, first, second } of clashes)
    process.stderr.write(
      `error: ${entry}: provided by ${first.package} (${relative(cwd, first.target)}) and by ${second.package} (${relative(cwd, second.target)}); nothing was synced.\n`,
    );
  process.exit(CLASH_EXIT_CODE);
}

/**
 * @param {Target[]} targets
 * @returns {SyncResult}
 */
function sync(targets) {
  /** @type {string[]} */
  const warnings = [];
  const { skills: desired, clashes } = discoverSkills(warnings);
  failOnClashes(clashes);
  const results = targets.map((target) =>
    syncTarget(target, desired, warnings),
  );
  /** @param {string} name */
  const statusOf = (name) =>
    Object.fromEntries(results.map((r) => [r.target, r.statuses.get(name)]));
  const skills = [...desired].map(([name, info]) => ({
    name,
    ...info,
    status: statusOf(name),
  }));
  return {
    targets: results.map(({ statuses, ...rest }) => rest),
    warnings,
    skills,
  };
}

/**
 * @param {string | undefined} status
 * @returns {string | undefined}
 */
function listStatus(status) {
  return DRY_RUN && status === STATUS.added ? "not synced yet" : status;
}

/**
 * @param {ListedSkill} skill
 * @param {SyncResult["targets"]} targets
 * @returns {(string | undefined)[]}
 */
function listRow(skill, targets) {
  const pkg = skill.version
    ? `${skill.package}@${textIfTruthy(skill.version)}`
    : skill.package;
  const statuses = targets.map((t) =>
    listStatus(
      Object.hasOwn(skill.status, t.target)
        ? skill.status[t.target]
        : undefined,
    ),
  );
  return [
    skill.name,
    skill.skill,
    pkg,
    skill.origin,
    ...statuses,
    relative(cwd, skill.target),
  ];
}

/**
 * @param {string[][]} rows
 */
function printTable(rows) {
  const widths = rows[0].map((_, i) =>
    Math.max(...rows.map((row) => row[i].length)),
  );
  for (const row of rows)
    log(
      row
        .map((cell, i) => cell.padEnd(widths[i]))
        .join("  ")
        .trimEnd(),
    );
}

/**
 * @param {SyncResult} result
 */
function printList(result) {
  if (!result.skills.length) {
    log(
      "No installed package ships skills (antelopeJs.skills) — nothing to sync.",
    );
    return;
  }
  const header = [
    "ENTRY",
    "SKILL",
    "PACKAGE",
    "FROM",
    ...result.targets.map((t) => t.target.toUpperCase()),
    "SOURCE",
  ];
  printTable([
    header,
    ...result.skills.map((skill) => listRow(skill, result.targets)),
  ]);
  for (const { dir, removed } of result.targets) {
    for (const name of removed)
      log(
        `stale: ${dir}/${name} (its package is gone; the next sync removes it)`,
      );
  }
}

/**
 * @param {SyncResult} result
 */
function printChanges(result) {
  const verb = DRY_RUN ? "would add" : "add";
  const verbRm = DRY_RUN ? "would remove" : "remove";
  for (const { dir, added, removed, kept } of result.targets) {
    for (const name of added) log(`${verb}    ${dir}/${name}`);
    for (const name of removed) log(`${verbRm} ${dir}/${name}`);
    log(
      `${dir}: ${added.length} added, ${removed.length} removed, ${kept.length} up to date.`,
    );
  }
}

/**
 * @param {SyncResult} result
 */
function printJson(result) {
  const skills = result.skills.map(({ target, ...rest }) => ({
    ...rest,
    target: relative(cwd, target),
  }));
  console.log(
    JSON.stringify({ project: true, dryRun: DRY_RUN, ...result, skills }),
  );
}

const targets = selectedTargets();
if (!isAntelopeProject(cwd)) {
  log(
    "Not an AntelopeJS project (no antelope.config.* and no @antelopejs/core dependency); nothing to do.",
  );
  if (JSON_OUT)
    console.log(
      JSON.stringify({ project: false, targets: [], warnings: [], skills: [] }),
    );
  process.exit(0);
}

const result = sync(targets);
for (const w of result.warnings) warn(w);
const printers = [
  [JSON_OUT, printJson],
  [LIST, printList],
  [true, printChanges],
];
printers.find(([applies]) => applies)[1](result);
