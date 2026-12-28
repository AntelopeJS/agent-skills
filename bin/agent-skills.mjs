#!/usr/bin/env node
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import manifest from "../package.json" with { type: "json" };

const ROOT_DIR = join(import.meta.dirname, "..");
const FAILURE_EXIT_CODE = 1;
const HELP_FLAGS = ["--help", "-h"];
/**
 * @typedef {object} Command
 * @property {string} script
 * @property {string[]} args
 * @property {string} help
 */

/** @type {Record<string, Command>} */
const COMMANDS = {
  sync: {
    script: "plugin/scripts/sync-skills.mjs",
    args: [],
    help: "link package-shipped skills into .claude/skills and .agents/skills",
  },
  list: {
    script: "plugin/scripts/sync-skills.mjs",
    args: ["--list"],
    help: "list package-shipped skills and their sync status",
  },
  interface: {
    script: "plugin/scripts/resolve-interface.mjs",
    args: [],
    help: "look up an interface contract (list, show, contract, versions…)",
  },
  verify: {
    script: "scripts/verify.mjs",
    args: [],
    help: "report API names an answer or diff uses that no installed package exports",
  },
  evals: {
    script: "scripts/evals.mjs",
    args: [],
    help: "score which skills a prompt triggers and the answers they produce (trigger, answers, prepare, exec, score, lift, check)",
  },
};

function printUsage() {
  const lines = Object.entries(COMMANDS).map(
    ([name, { help }]) => `  ${name.padEnd(10)} ${help}`,
  );
  process.stdout.write(
    `Usage: agent-skills <command> [options]\n\nCommands:\n${lines.join("\n")}\n\n`,
  );
  process.stdout.write(
    "sync and list accept --target claude|codex|all (default: all), --dry-run and --json.\n",
  );
  process.stdout.write("verify and evals accept --help.\n");
}

const [name, ...rest] = process.argv.slice(2);
if (name === "--version") {
  process.stdout.write(`${manifest.version}\n`);
  process.exit();
}
const command =
  name !== undefined && Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : null;
if (!command) {
  printUsage();
  process.exit(!name || HELP_FLAGS.includes(name) ? 0 : FAILURE_EXIT_CODE);
}

const script = join(ROOT_DIR, command.script);
process.argv = [process.execPath, script, ...command.args, ...rest];
await import(pathToFileURL(script).href);
