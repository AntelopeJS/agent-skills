# @antelopejs/agent-skills

Finds the agent skills that AntelopeJS packages ship. The Claude Code and Codex plugin of [AntelopeJS/agent-skills](https://github.com/AntelopeJS/agent-skills) and the dms-assistant module both call it, so they see the same skills.

## Sync on install

The `agent-skills` bin links the skills a project's packages ship into `.claude/skills/` (Claude Code) and `.agents/skills/` (Codex), with no plugin. Add the package as a dev dependency and call it from `postinstall` in an application:

```json
{
  "scripts": { "postinstall": "agent-skills sync" }
}
```

In a package that gets published, call it from `prepare` instead: npm also runs the `postinstall` of a published package for the people who install it, and their install fails because they do not have the dev dependency.

```json
{
  "scripts": { "prepare": "agent-skills sync" }
}
```

`agent-skills sync` runs the same sync as the plugin's `/antelopejs:sync-skills`, from a copy of `plugin/scripts/sync-skills.mjs` made when the package is packed. It prints nothing on success. Outside an AntelopeJS project (no `antelope.config.*` and no `@antelopejs/core` dependency), or when the sync fails, it prints a warning and exits 0, so the install goes on. With either script, though, an install without dev dependencies (`npm install --omit=dev`, `pnpm install --prod`) fails, because `agent-skills` is not there to run: if you use one, for example to deploy, write the script as `agent-skills sync || exit 0`. The plugin's Claude Code side has no hooks, so this script or the skill is how Claude Code gets the package skills.

## Skill discovery

A package ships skills by declaring `antelopeJs.skills` in its `package.json`: directories (relative to the package root) whose subdirectories each hold a `SKILL.md`. This package decides which packages count and which copy of each wins. Reading the skills inside the directories, and naming them, stays with the caller.

```js
import { collectSkillPackages } from "@antelopejs/agent-skills";

const packages = collectSkillPackages({
  modules: [{ dir: "/app/.antelope/cache/dms", id: "dms" }],
  project: "/app",
  installed: ["/app/node_modules/@antelopejs/core"],
  onWarning: (message) => console.warn(message),
});
```

Each result is `{ name, version, dir, skillDirs, kind }`. `skillDirs` are absolute and inside `dir`, links followed. A skill inside them can still be a link that leads out of the package: a caller that reads one checks its real path.

## Priority

Candidates are ordered, and the first one to carry a package name keeps it:

1. the `modules`, in the order given, then the `installed` directories whose `package.json` sets `antelopeJs.implements`;
2. the `dependencies` and `optionalDependencies` of every module, resolved from the module's real path through `node_modules/<dep>` in its ancestors;
3. the `dependencies`, `optionalDependencies` and `devDependencies` of `project`, resolved the same way;
4. the `installed` directories.

A module or dependency with a readable manifest and a name reserves that name even when it ships no skills, so the copy a runtime runs always hides an installed copy. A package without a `name` falls back to the module `id`, or to the dependency's own name, and is skipped when it has neither.

Only packages with at least one skill directory are returned. A skill directory outside its package, or a link that leads out of it, is dropped and reported through `onWarning`. A missing or malformed `package.json` reads as absent and never throws.

## Plugin skills

The package also carries every skill of the `antelopejs` plugin, copied from `plugin/skills/` when it is packed, for a catalog to list them. Their bodies call the plugin's scripts, so they run only from the plugin.

```js
import { pluginSkillsDir } from "@antelopejs/agent-skills";
```

`pluginSkillsDir` is the absolute path of their directory: one subdirectory per skill, each holding a `SKILL.md`. The package does not declare them in `antelopeJs.skills`, so the plugin's sync never links them a second time into a project that installs this package. A source checkout has the directory only while the package is packed.

## Requirements

Node.js 24 or later. The package is an ES module with no dependencies and no top-level `await`, so a CommonJS caller loads it with `require()`.
