import { readFileSync } from "node:fs";

/** The file that lists the public variables of a sketch, between {@link START} and {@link END}. */
export const SKETCH_VARIABLES_FILE = new URL(
  "../../evals/sketch-variables.md",
  import.meta.url,
);
const START = "<!-- sketch-variables:start -->";
const END = "<!-- sketch-variables:end -->";

/**
 * @param {string} text
 * @returns {[number, number]}
 */
function listBounds(text) {
  const start = text.indexOf(START);
  const end = text.indexOf(END);
  if (start < 0 || end < start)
    throw new Error(`the file has no ${START} … ${END} block`);
  return [start + START.length, end];
}

/**
 * @param {string} text
 * @param {readonly { name: string }[]} variables
 * @returns {string}
 */
export function withVariablesList(text, variables) {
  const [start, end] = listBounds(text);
  const list = variables.map(({ name }) => name).join("\n");
  return `${text.slice(0, start)}\n\n${list}\n\n${text.slice(end)}`;
}

/**
 * @param {string} [text]
 * @returns {Set<string>}
 */
export function listedVariables(
  text = readFileSync(SKETCH_VARIABLES_FILE, "utf8"),
) {
  const [start, end] = listBounds(text);
  return new Set(
    text
      .slice(start, end)
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean),
  );
}
