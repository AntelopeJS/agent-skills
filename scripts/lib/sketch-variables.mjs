import { readFileSync } from "node:fs";

/** The file that lists the public variables of a sketch, between {@link START} and {@link END}. */
export const SKETCH_VARIABLES_FILE = new URL(
  "../../evals/sketch-variables.md",
  import.meta.url,
);
const START = "<!-- sketch-variables:start -->";
const END = "<!-- sketch-variables:end -->";
const ITEM_RE = /^- ((?:`--[\w-]+`(?:, )?)+): /;
const NAME_RE = /--[\w-]+/g;

/**
 * @typedef {object} PublicVariable
 * @property {string} name
 * @property {string | undefined} description
 */

/**
 * One item per public variable, consecutive variables that share a
 * description in one item, each naming the `--sketch-*` aliases that stand
 * for it.
 * @param {readonly PublicVariable[]} variables
 * @param {ReadonlyMap<string, string>} aliases alias name to public name
 * @returns {string}
 */
export function variablesList(variables, aliases) {
  /** @type {{ names: string[], use: string }[]} */
  const items = [];
  for (const { name, description } of variables) {
    const older = [...aliases].flatMap(([alias, target]) =>
      target === name ? [`\`${alias}\``] : [],
    );
    const use = [
      description?.replace(/\s+/g, " ").trim(),
      older.length ? `Older sketches: ${older.join(", ")}.` : "",
    ]
      .filter(Boolean)
      .join(" ");
    const last = items.at(-1);
    if (last && last.use === use && !older.length) last.names.push(name);
    else items.push({ names: [name], use });
  }
  return items
    .map(
      ({ names, use }) =>
        `- ${names.map((name) => `\`${name}\``).join(", ")}: ${use}`,
    )
    .join("\n");
}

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
 * @param {string} list
 * @returns {string}
 */
export function withVariablesList(text, list) {
  const [start, end] = listBounds(text);
  return `${text.slice(0, start)}\n\n${list}\n\n${text.slice(end)}`;
}

/**
 * The public variable names the file lists.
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
      .flatMap((line) => line.match(ITEM_RE)?.[1].match(NAME_RE) ?? []),
  );
}
