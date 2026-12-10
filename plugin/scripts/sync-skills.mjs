#!/usr/bin/env node
import {
  existsSync,
  mkdirSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
  readlinkSync,
} from "node:fs";
import { join, relative, resolve, dirname } from "node:path";

import {
  fieldOf,
  isDirectorySafe,
  lstatSafe,
  readJsonSafe,
  readTextSafe,
  readdirSafe,
} from "./lib/safe-read.mjs";
import { compareText, isText, textIfTruthy } from "./lib/values.mjs";
import { candidatePackages } from "./lib/skill-packages.mjs";

/**
 * @typedef {object} Target
 * @property {string} name
 * @property {string} label
 * @property {string} dir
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
 * @property {Map<string, SkillInfo>} desired
 * @property {Set<string>} managed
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

const args = process.argv.slice(2);
const argv = new Set(args);
const LIST = argv.has("--list");
const QUIET = argv.has("--quiet");
const JSON_OUT = argv.has("--json");
const DRY_RUN = argv.has("--dry-run") || LIST;

const cwd = process.cwd();
const MANIFEST_FILE = ".ajs-managed.json";
const GITIGNORE_FILE = ".gitignore";
const TARGET_FLAG = "--target";
const ALL_TARGETS = "all";
const USAGE_EXIT_CODE = 2;
const CLASH_EXIT_CODE = 1;
const DMS_PACKAGE = "@antelopejs/dms";
const DMS_MARKER_SKILL = "dms-pages";
/** @type {Record<string, Target>} */
const TARGETS = {
  claude: {
    name: "claude",
    label: ".claude/skills",
    dir: join(cwd, ".claude", "skills"),
  },
  codex: {
    name: "codex",
    label: ".agents/skills",
    dir: join(cwd, ".agents", "skills"),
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
 * each contain a SKILL.md. Every declared skill is linked, as a RELATIVE
 * symlink named after its skill directory, into each target:
 *   claude — `.claude/skills/` (Claude Code)
 *   codex  — `.agents/skills/` (OpenAI Codex)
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
 * tracks them in its own `.ajs-managed.json`, and a generated `.gitignore` there
 * keeps them out of git. Managed entries whose package or skill disappeared are
 * pruned.
 *
 * Flags:
 *   --target claude|codex|all
 *              Which skills directories to sync (default: all).
 *   --quiet    No output but errors, warnings included (hook mode).
 *   --json     Machine-readable summary on stdout.
 *   --dry-run  Report what would change without touching the filesystem.
 *   --list     Show every package-shipped skill, its source and its status;
 *              changes nothing.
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
 * @returns {string | undefined}
 */
function targetFlagValue() {
  const inline = args.find((arg) => arg.startsWith(`${TARGET_FLAG}=`));
  if (inline) return inline.slice(TARGET_FLAG.length + 1);
  const index = args.indexOf(TARGET_FLAG);
  return index < 0 ? ALL_TARGETS : args[index + 1];
}

/**
 * @returns {Target[]}
 */
function selectedTargets() {
  const value = targetFlagValue();
  if (value === ALL_TARGETS) return Object.values(TARGETS);
  if (value !== undefined && Object.hasOwn(TARGETS, value))
    return [TARGETS[value]];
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
 * Every skill declared by the discovered packages, keyed by entry name, and the
 * entry names two packages both produce.
 * @param {string[]} warnings
 * @returns {Discovery}
 */
function discoverSkills(warnings) {
  /** @type {Map<string, SkillInfo>} */
  const skills = new Map();
  /** @type {Clash[]} */
  const clashes = [];
  const sources = candidatePackages(cwd, (message) => warnings.push(message));
  for (const source of sources) collectPackageSkills(source, skills, clashes);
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
 * The entry name of a package's skill: the skill's directory name when it
 * already starts with the package's short name as a whole word, else the short
 * name and the directory name joined by a dash.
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
 * @param {Map<string, SkillInfo>} skills
 * @param {Clash[]} clashes
 */
function collectPackageSkills(source, skills, clashes) {
  const { name: pkgName, version, skillDirs, origin } = source;
  const moduleShort = pkgName.slice(pkgName.lastIndexOf("/") + 1);
  for (const dir of skillDirs) {
    for (const sub of readdirSafe(dir)) {
      const skillDir = join(dir, sub);
      if (!isDirectorySafe(skillDir) || !existsSync(join(skillDir, "SKILL.md")))
        continue;
      const entryName = entryNameOf(moduleShort, sub);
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
 * @returns {string[]}
 */
function loadManifest(target) {
  const data = readJsonSafe(join(target.dir, MANIFEST_FILE));
  const entries = fieldOf(data, "entries");
  return Array.isArray(entries) ? entries.filter(isText) : [];
}

/**
 * @param {Target} target
 * @param {Iterable<string>} entries
 */
function saveManifest(target, entries) {
  writeFileSync(
    join(target.dir, MANIFEST_FILE),
    `${JSON.stringify({ entries: [...entries].sort(compareText) }, null, 2)}\n`,
  );
}

/**
 * @param {Target} target
 * @param {Iterable<string>} entries
 */
function writeGitignore(target, entries) {
  const path = join(target.dir, GITIGNORE_FILE);
  const lines = [
    "# Managed by the antelopejs agent skills sync — do not edit.",
    GITIGNORE_FILE,
    MANIFEST_FILE,
    ...[...entries].sort(compareText),
  ];
  const content = `${lines.join("\n")}\n`;
  if (readTextSafe(path) === content) return;
  writeFileSync(path, content);
}

/**
 * @param {string} linkPath
 * @param {string} target
 * @returns {boolean}
 */
function symlinkPointsTo(linkPath, target) {
  const st = lstatSafe(linkPath);
  if (!st?.isSymbolicLink()) return false;
  try {
    return (
      resolve(dirname(linkPath), readlinkSync(linkPath)) === resolve(target)
    );
  } catch {
    return false;
  }
}

/**
 * Drops managed entries that are no longer desired. A managed entry the user
 * replaced with a real file or directory becomes theirs and leaves the manifest.
 * @param {SyncState} state
 */
function pruneManaged(state) {
  const { target, desired, managed, removed, warnings } = state;
  for (const name of managed) {
    const linkPath = join(target.dir, name);
    const wanted = desired.has(name);
    const st = lstatSafe(linkPath);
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
    if (st && !DRY_RUN) unlinkSync(linkPath);
    if (st) removed.push(name);
    managed.delete(name);
  }
}

/**
 * @param {string} name
 * @param {string} skillDir
 * @param {SyncState} state
 * @returns {string}
 */
function linkSkill(name, skillDir, state) {
  const { target } = state;
  const linkPath = join(target.dir, name);
  const st = lstatSafe(linkPath);
  if (st && !state.managed.has(name)) {
    state.warnings.push(
      `${name}: already exists in ${target.label} and is not managed — skipped.`,
    );
    return STATUS.skipped;
  }
  state.managed.add(name);
  if (symlinkPointsTo(linkPath, skillDir)) return STATUS.linked;
  if (!DRY_RUN) {
    mkdirSync(target.dir, { recursive: true });
    if (st) unlinkSync(linkPath);
    symlinkSync(relative(target.dir, skillDir), linkPath);
  }
  return STATUS.added;
}

/**
 * @param {Target} target
 * @param {Set<string>} managed
 */
function persist(target, managed) {
  if (
    DRY_RUN ||
    (managed.size === 0 && !existsSync(join(target.dir, MANIFEST_FILE)))
  )
    return;
  mkdirSync(target.dir, { recursive: true });
  saveManifest(target, managed);
  writeGitignore(target, managed);
}

/**
 * @param {Target} target
 * @param {Map<string, SkillInfo>} desired
 * @param {string[]} warnings
 * @returns {TargetResult}
 */
function syncTarget(target, desired, warnings) {
  /** @type {SyncState} */
  const state = {
    target,
    desired,
    managed: new Set(loadManifest(target)),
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
  persist(target, state.managed);
  /** @param {string} status */
  const named = (status) =>
    [...statuses].filter(([, s]) => s === status).map(([name]) => name);
  return {
    target: target.name,
    dir: target.label,
    added: named(STATUS.added),
    removed: state.removed,
    kept: named(STATUS.linked),
    statuses,
  };
}

/**
 * Two packages producing one entry name cannot both be linked: report each
 * clash on stderr, whatever the flags, and stop before any target is touched.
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
