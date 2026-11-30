#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";

const GIT_ENV = { ...process.env, GIT_DIR: ".git", GIT_WORK_TREE: "." };
const useShell = process.platform === "win32";

/**
 * @param {string} command
 * @param {string[]} args
 * @returns {boolean}
 */
function succeeds(command, args) {
  const { status } = spawnSync(command, args, {
    env: GIT_ENV,
    shell: useShell,
    stdio: "ignore",
  });
  return status === 0;
}

/**
 * Installs the lefthook git hooks in a git checkout that has git and lefthook.
 * npm runs `prepare` under cmd.exe on Windows when it installs the package
 * from Git, so the step is Node, not a POSIX shell line.
 */
function installHooks() {
  if (
    existsSync(".git") &&
    succeeds("git", ["rev-parse", "--git-dir"]) &&
    succeeds("lefthook", ["--version"])
  ) {
    spawnSync("lefthook", ["install"], {
      env: GIT_ENV,
      shell: useShell,
      stdio: "inherit",
    });
  }
}

installHooks();
