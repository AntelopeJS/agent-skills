import { readFileSync } from "node:fs";

/** The skill that gives sketch authors the public variables, between {@link START} and {@link END}. */
export const MOCKUP_SKILL = new URL(
  "../../plugin/skills/dms-mockup/SKILL.md",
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
 * @param {string} skill
 * @returns {[number, number]}
 */
function listBounds(skill) {
  const start = skill.indexOf(START);
  const end = skill.indexOf(END);
  if (start < 0 || end < start)
    throw new Error(`the skill has no ${START} … ${END} block`);
  return [start + START.length, end];
}

/**
 * @param {string} skill
 * @param {string} list
 * @returns {string}
 */
export function withVariablesList(skill, list) {
  const [start, end] = listBounds(skill);
  return `${skill.slice(0, start)}\n\n${list}\n\n${skill.slice(end)}`;
}

/**
 * The public variable names the skill lists.
 * @param {string} [skill]
 * @returns {Set<string>}
 */
export function listedVariables(skill = readFileSync(MOCKUP_SKILL, "utf8")) {
  const [start, end] = listBounds(skill);
  return new Set(
    skill
      .slice(start, end)
      .split("\n")
      .flatMap((line) => line.match(ITEM_RE)?.[1].match(NAME_RE) ?? []),
  );
}
