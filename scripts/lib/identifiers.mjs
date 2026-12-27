import { isText } from "../../plugin/scripts/lib/values.mjs";

const FENCE_RE = /^\s*(`{3,}|~{3,})\s*(\w*)/;
const DIFF_RE = /^(diff --git |@@ -\d|\+\+\+ |--- a\/)/m;
const INLINE_CODE_RE = /`([^`\n]+)`/g;
const INLINE_IDENTIFIER_RE = /^@?[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/;
const API_NAME_RE = /^[A-Z](?=[\w$]*[a-z])[\w$]{2,}$/;
const MIN_NAME_LENGTH = 3;

const IMPORT_PATTERNS = [
  {
    kind: "import",
    re: /\bimport\s+(?:type\s+)?([\w$*{}\s,]+?)\s+from\s*["']([^"']+)["']/g,
  },
  {
    kind: "export",
    re: /\bexport\s+(?:type\s+)?(\{[\w$\s,]*\})\s*from\s*["']([^"']+)["']/g,
  },
  {
    kind: "require",
    re: /\b(?:const|let|var)\s+([\w$]+|\{[\w$\s,:]*\})\s*=\s*(?:await\s+)?require\(\s*["']([^"']+)["']\s*\)/g,
  },
  {
    kind: "side-effect",
    re: /\bimport\s*\(?\s*["']([^"']+)["']\s*\)?/g,
    clauseless: true,
  },
  {
    kind: "side-effect",
    re: /\brequire\(\s*["']([^"']+)["']\s*\)/g,
    clauseless: true,
  },
];
const REFERENCE_PATTERNS = [
  /@([A-Za-z_$][\w$]*)/g,
  /\bnew\s+([A-Za-z_$][\w$]*)/g,
  /\b([A-Za-z_$][\w$]*)\s*\(/g,
  /\b([A-Za-z_$][\w$]*)\.[A-Za-z_$]/g,
  /\b(?:extends|implements)\s+([A-Za-z_$][\w$]*)/g,
];
const DECLARATION_RE =
  /\b(?:class|interface|type|enum|function|const|let|var|namespace)\s+([A-Za-z_$][\w$]*)/g;
const DESTRUCTURING_RE = /\b(?:const|let|var)\s+\{([^}]*)\}\s*=/g;
const TYPE_UTILITIES = [
  "Partial",
  "Required",
  "Readonly",
  "Record",
  "Pick",
  "Omit",
  "Exclude",
  "Extract",
  "NonNullable",
  "Parameters",
  "ReturnType",
  "InstanceType",
  "Awaited",
  "ConstructorParameters",
  "ThisType",
  "Uppercase",
  "Lowercase",
  "Capitalize",
  "Uncapitalize",
  "PromiseLike",
  "ArrayLike",
  "Iterable",
  "AsyncIterable",
  "IterableIterator",
  "Generator",
  "AsyncGenerator",
  "PropertyKey",
  "NodeJS",
  "Buffer",
];
const GLOBALS = new Set([
  ...Object.getOwnPropertyNames(globalThis),
  ...TYPE_UTILITIES,
]);

/**
 * @typedef {object} Source
 * @property {string} text
 * @property {number[]} lines The original line number of each line of `text`.
 */

/**
 * @typedef {object} NamedBinding
 * @property {string} imported
 * @property {string} local
 */

/**
 * @typedef {object} ImportStatement
 * @property {string} specifier
 * @property {string} kind
 * @property {number} line
 * @property {NamedBinding[]} names
 * @property {string[]} bound
 */

/**
 * @typedef {object} ApiReference
 * @property {string} name
 * @property {number} line
 */

/**
 * @param {string} text
 * @returns {string}
 */
function blank(text) {
  return text.replace(/[^\n]/g, " ");
}

/**
 * Maps an offset in `source.text` to the line it came from.
 * @param {Source} source
 * @returns {(index: number) => number}
 */
function lineFinder(source) {
  const starts = [0];
  for (const match of source.text.matchAll(/\n/g)) starts.push(match.index + 1);
  return (index) => {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (starts[middle] <= index) low = middle;
      else high = middle - 1;
    }
    return source.lines[low];
  };
}

/**
 * @param {(string | null)[]} lines
 * @param {(entry: { text: string | null, line: number }, index: number) => boolean} keep
 * @returns {Source}
 */
function collectLines(lines, keep) {
  const kept = lines
    .map((text, index) => ({ text, line: index + 1 }))
    .filter(keep);
  return {
    text: kept.map((entry) => entry.text).join("\n"),
    lines: kept.map((entry) => entry.line),
  };
}

/**
 * @param {string} line A line of a unified diff.
 * @returns {string | null} The text it adds, null when it adds none.
 */
function addedText(line) {
  return /^\+(?!\+\+)/.test(line) ? line.slice(1) : null;
}

/**
 * @param {string} text
 * @returns {{ code: Source, prose: Source }}
 */
function splitMarkdown(text) {
  /** @type {{ marker: string, diff: boolean } | null} */
  let open = null;
  const tagged = text.split("\n").map((line) => {
    const [, marker, info] = FENCE_RE.exec(line) ?? [];
    if (open === null) {
      if (marker) open = { marker, diff: info === "diff" };
      return { line, code: false };
    }
    if (marker?.startsWith(open.marker) && line.trim() === marker) {
      open = null;
      return { line, code: false };
    }
    return { line: open.diff ? addedText(line) : line, code: true };
  });
  const lines = tagged.map((entry) => entry.line);
  return {
    code: collectLines(
      lines,
      ({ text }, index) => tagged[index].code && text !== null,
    ),
    prose: collectLines(lines, (_, index) => !tagged[index].code),
  };
}

/**
 * @param {string} text
 * @returns {{ code: Source, prose: Source }}
 */
function splitDiff(text) {
  const added = collectLines(
    text.split("\n").map(addedText),
    (line) => line.text !== null,
  );
  return { code: added, prose: { text: "", lines: [] } };
}

/**
 * @param {string} list
 * @param {string | RegExp} separator
 * @returns {NamedBinding[]}
 */
function parseNamed(list, separator) {
  return list
    .split(",")
    .map((token) => token.trim().replace(/^type\s+/, ""))
    .filter(Boolean)
    .map((token) => {
      const [imported, local] = token
        .split(separator)
        .map((part) => part.trim());
      return { imported, local: local || imported };
    });
}

/**
 * @param {string} clause
 * @param {string} kind
 * @returns {{ names: NamedBinding[], bound: string[] }}
 */
function parseClause(clause, kind) {
  const separator = kind === "require" ? ":" : /\s+as\s+/;
  const braces = clause.match(/\{([^}]*)\}/);
  const named = braces ? parseNamed(braces[1], separator) : [];
  const rest = clause.replace(/\{[^}]*\}/, "");
  const namespace = rest.match(/\*\s*as\s+([\w$]+)/)?.[1];
  const plain = rest.replace(/\*\s*as\s+[\w$]+/, "").match(/[\w$]+/)?.[0];
  const unchecked = [plain, namespace].filter(isText);
  return {
    names: named,
    bound: [...named.map((name) => name.local), ...unchecked],
  };
}

/**
 * @param {Source} source
 * @returns {{ imports: ImportStatement[], remaining: string }}
 */
function extractImports(source) {
  const lineAt = lineFinder(source);
  let text = source.text;
  /** @type {(ImportStatement & { index: number })[]} */
  const found = [];
  for (const { kind, re, clauseless } of IMPORT_PATTERNS) {
    for (const match of text.matchAll(re)) {
      const [, first, second] = match;
      const specifier = clauseless ? first : second;
      const parsed = clauseless
        ? { names: [], bound: [] }
        : parseClause(first, kind);
      found.push({
        index: match.index,
        specifier,
        kind,
        line: lineAt(match.index),
        ...parsed,
      });
    }
    text = text.replace(re, blank);
  }
  const imports = found
    .sort((left, right) => left.index - right.index)
    .map(({ index, ...rest }) => rest);
  return { imports, remaining: text };
}

/**
 * @param {string} code
 * @returns {Set<string>}
 */
function declaredNames(code) {
  const names = [...code.matchAll(DECLARATION_RE)].map((match) => match[1]);
  const destructured = [...code.matchAll(DESTRUCTURING_RE)].flatMap((match) =>
    parseNamed(match[1], ":").map((name) => name.local),
  );
  return new Set([...names, ...destructured]);
}

/**
 * @param {Source} prose
 * @returns {ApiReference[]}
 */
function inlineReferences(prose) {
  const lineAt = lineFinder(prose);
  return [...prose.text.matchAll(INLINE_CODE_RE)]
    .map((match) => ({
      term: match[1].trim().replace(/\(.*\)$/, ""),
      index: match.index,
    }))
    .filter(({ term }) => INLINE_IDENTIFIER_RE.test(term))
    .map(({ term, index }) => ({
      name: term.replace(/^@/, "").split(".")[0],
      line: lineAt(index),
    }));
}

/**
 * @param {Source} code
 * @param {string} remaining
 * @returns {ApiReference[]}
 */
function codeReferences(code, remaining) {
  const lineAt = lineFinder(code);
  return REFERENCE_PATTERNS.flatMap((re) =>
    [...remaining.matchAll(re)].map((match) => ({
      name: match[1],
      line: lineAt(match.index),
    })),
  );
}

/**
 * @param {ApiReference[]} candidates
 * @param {Set<string>} excluded
 * @returns {ApiReference[]}
 */
function uniqueReferences(candidates, excluded) {
  /** @type {Map<string, ApiReference>} */
  const seen = new Map();
  for (const candidate of candidates) {
    const keep =
      API_NAME_RE.test(candidate.name) &&
      candidate.name.length >= MIN_NAME_LENGTH;
    if (keep && !excluded.has(candidate.name) && !seen.has(candidate.name))
      seen.set(candidate.name, candidate);
  }
  return [...seen.values()].sort(
    (left, right) =>
      left.line - right.line || left.name.localeCompare(right.name),
  );
}

/**
 * Extracts the API surface an answer or a diff relies on: the names it imports
 * from each module specifier, and (for answers) the API-shaped names it uses
 * without importing them. Names declared in the text itself, JavaScript
 * globals and TypeScript utility types are left out.
 *
 * `mode` is `diff` when the text is a unified diff (added lines only, imports
 * only) and `markdown` otherwise (code fences, inline code and imports; a
 * `diff` fence counts for the lines it adds).
 * @param {string} text
 * @returns {{ mode: string, imports: ImportStatement[], references: ApiReference[] }}
 */
export function extractApiReferences(text) {
  const markdown = splitMarkdown(text);
  const mode = DIFF_RE.test(markdown.prose.text) ? "diff" : "markdown";
  const { code, prose } = mode === "diff" ? splitDiff(text) : markdown;
  const { imports, remaining } = extractImports(code);
  if (mode === "diff") return { mode, imports, references: [] };
  const excluded = new Set([
    ...GLOBALS,
    ...declaredNames(code.text),
    ...imports.flatMap((entry) => entry.bound),
  ]);
  const candidates = [
    ...inlineReferences(prose),
    ...codeReferences(code, remaining),
  ];
  return { mode, imports, references: uniqueReferences(candidates, excluded) };
}
