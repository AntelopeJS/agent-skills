#!/usr/bin/env node

import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";

import {
  compileDesign,
  dmsDefaultDesign,
  SKETCH_ALIASES,
} from "@antelopejs/dms-design";

import {
  SKETCH_VARIABLES_FILE,
  variablesList,
  withVariablesList,
} from "./lib/sketch-variables.mjs";

const EXIT = { ok: 0, failed: 1, usage: 2 };
const USAGE = `Usage: sketch-variables [--check]

Writes the public variables of the DMS default design (@antelopejs/dms-design)
into the sketch-variables block of evals/sketch-variables.md. With
--check, writes nothing and fails when the block differs.
`;

/**
 * @returns {number}
 */
function main() {
  /** @type {ReturnType<typeof parseArgs> | null} */
  let args;
  try {
    args = parseArgs({
      options: {
        check: { type: "boolean" },
        help: { type: "boolean", short: "h" },
      },
    });
  } catch {
    args = null;
  }
  if (!args || args.values.help) {
    process.stdout.write(USAGE);
    return args ? EXIT.ok : EXIT.usage;
  }
  const dms = dmsDefaultDesign();
  const list = variablesList(
    compileDesign(dms.sources, dms).publicVariables,
    SKETCH_ALIASES,
  );
  const current = readFileSync(SKETCH_VARIABLES_FILE, "utf8");
  const generated = withVariablesList(current, list);
  if (generated === current) return EXIT.ok;
  if (args.values.check) {
    process.stderr.write(
      "The public variables of evals/sketch-variables.md differ from @antelopejs/dms-design: run node scripts/sketch-variables.mjs\n",
    );
    return EXIT.failed;
  }
  writeFileSync(SKETCH_VARIABLES_FILE, generated);
  return EXIT.ok;
}

process.exit(main());
