#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { join } from "node:path";

const SYNC_SCRIPT = join(import.meta.dirname, "..", "sync", "sync-skills.mjs");
const USAGE_EXIT_CODE = 2;
const WARNINGS = {
  synced: "",
  notProject:
    "warning: not an AntelopeJS project (no antelope.config.* and no @antelopejs/core dependency), so no skills were synced.\n",
  failed:
    "warning: the AntelopeJS skill sync failed; fix the error above, then run `agent-skills sync` again.\n",
};

/**
 * @param {unknown} value
 * @returns {value is { project: boolean }}
 */
function isSyncSummary(value) {
  return (
    typeof value === "object" &&
    value !== null &&
    "project" in value &&
    typeof value.project === "boolean"
  );
}

/**
 * @returns {keyof typeof WARNINGS} what the sync script did, from its `--json` summary
 */
function runSync() {
  const child = spawnSync(process.execPath, [SYNC_SCRIPT, "--json"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });
  if (child.error || child.status !== 0) return "failed";
  try {
    /** @type {unknown} */
    const summary = JSON.parse(child.stdout);
    if (!isSyncSummary(summary)) return "failed";
    return summary.project ? "synced" : "notProject";
  } catch {
    return "failed";
  }
}

if (process.argv[2] === "sync" && process.argv.length === 3) {
  process.stderr.write(WARNINGS[runSync()]);
} else {
  process.stderr.write("usage: agent-skills sync\n");
  process.exitCode = USAGE_EXIT_CODE;
}
