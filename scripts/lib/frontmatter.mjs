const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;
const KEY_RE = /^([A-Za-z0-9_-]+):\s*(.*)$/;
const BLOCK_SCALAR_RE = /^[>|][+-]?$/;
const INLINE_LIST_RE = /^\[(.*)\]$/;
const NESTED_RE = /^(?:-\s|[\w-]+:(?:\s|$))/;
const QUOTED_RE = /^(["'])([\s\S]*)\1$/;

/**
 * @param {string} value
 * @returns {string}
 */
function unquote(value) {
  const quoted = value.match(QUOTED_RE);
  return quoted ? quoted[2] : value;
}

/**
 * @param {string} raw
 * @returns {string | string[]}
 */
function parseScalar(raw) {
  const value = raw.trim();
  const list = value.match(INLINE_LIST_RE);
  if (!list) return unquote(value);
  return list[1]
    .split(",")
    .map((item) => unquote(item.trim()))
    .filter(Boolean);
}

/**
 * @param {string} line
 * @returns {boolean}
 */
function isIndented(line) {
  return line === "" || /^\s/.test(line);
}

/**
 * @param {string} indicator
 * @param {string[]} lines
 * @returns {string}
 */
function blockScalar(indicator, lines) {
  const parts = lines.map((line) => line.trim());
  if (indicator.startsWith("|")) return parts.join("\n").trim();
  return parts.filter(Boolean).join(" ");
}

/**
 * The text of a plain or quoted value, joined over the lines it runs on; empty
 * for a nested list or map.
 * @param {string} rest What follows the key on its line.
 * @param {string[]} lines
 * @returns {string}
 */
function flowText(rest, lines) {
  const parts = [rest, ...lines].map((line) => line.trim()).filter(Boolean);
  return !rest.trim() && NESTED_RE.test(parts[0] ?? "") ? "" : parts.join(" ");
}

/**
 * Minimal YAML frontmatter reader for SKILL.md files: scalar keys, quoted
 * strings, inline lists and block scalars (`>`, `|`), each over one line or
 * more. No dependency.
 * @param {string} text
 * @returns {{ data: Record<string, string | string[]>, body: string }}
 */
export function parseFrontmatter(text) {
  const match = text.match(FRONTMATTER_RE);
  if (!match) return { data: {}, body: text };
  const lines = match[1].split(/\r?\n/);
  /** @type {Record<string, string | string[]>} */
  const data = {};
  for (let index = 0; index < lines.length; index += 1) {
    const key = lines[index].match(KEY_RE);
    if (!key) continue;
    const [, name, rest] = key;
    const block = [];
    while (index + 1 < lines.length && isIndented(lines[index + 1]))
      block.push(lines[(index += 1)]);
    data[name] = BLOCK_SCALAR_RE.test(rest.trim())
      ? blockScalar(rest.trim(), block)
      : parseScalar(flowText(rest, block));
  }
  return { data, body: text.slice(match[0].length) };
}
