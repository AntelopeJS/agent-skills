import { parseArgs } from "node:util";

import { fieldOf } from "./safe-read.mjs";

const USAGE = `Usage: sync-skills [options]

  --target claude|codex|all
             Which skills directories to sync (default: all).
  --quiet    Errors only: no summary and no warnings (hook mode).
  --json     Machine-readable summary on stdout.
  --dry-run  Report what would change without touching the filesystem.
  --list     Show every package-shipped skill, its source and its status;
             changes nothing.
`;
export const USAGE_EXIT_CODE = 2;

/**
 * The options of the command line. An argument the script does not know ends it
 * before it changes anything. A `--` is what pnpm passes before them.
 */
export function readOptions() {
  try {
    const { values } = parseArgs({
      args: process.argv.slice(2).filter((arg) => arg !== "--"),
      options: {
        target: { type: "string", default: "all" },
        quiet: { type: "boolean", default: false },
        json: { type: "boolean", default: false },
        "dry-run": { type: "boolean", default: false },
        list: { type: "boolean", default: false },
        help: { type: "boolean", short: "h" },
      },
    });
    if (!values.help) return values;
    process.stdout.write(USAGE);
    process.exit(0);
  } catch (error) {
    process.stderr.write(`error: ${String(fieldOf(error, "message"))}\n`);
    process.exit(USAGE_EXIT_CODE);
  }
}
