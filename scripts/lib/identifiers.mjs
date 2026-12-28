import { isText } from "../../plugin/scripts/lib/values.mjs";

const FENCE_RE = /^\s*(`{3,}|~{3,})\s*(\w*)/;
const DIFF_RE = /^(diff --git |@@ -\d|\+\+\+ |--- a\/)/m;
const INLINE_CODE_RE = /`([^`\n]+)`/g;
const INLINE_IDENTIFIER_RE = /^@?[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/;
const STRING_OR_COMMENT_RE =
  /(["'`])(?:\\.|(?!\1)[^\\\n])*\1|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g;
/** A string, or a template that is not part of a run of backticks. */
const STRING_RE =
  /(["'])(?:\\.|(?!\1)[^\\\n])*\1|(?<!`)`(?!`)(?:\\.|[^`\\])*`(?!`)/g;
const INTERPOLATION_RE = /\$\{([^}]*)\}|[^\n]/g;
const API_NAME_RE = /^[A-Z](?=[\w$]*[a-z])[\w$]{2,}$/;
const MIN_NAME_LENGTH = 3;

const IMPORT_PATTERNS = [
  {
    kind: "import",
    re: /\bimport\s+(?:type\s+)?([\w$*{}\s,]+?)\s+from\s*["']([^"']+)["']/dg,
  },
  {
    kind: "export",
    re: /\bexport\s+(?:type\s+)?(\{[\w$\s,]*\}|\*(?:\s*as\s+[\w$]+)?)\s*from\s*["']([^"']+)["']/dg,
  },
  {
    kind: "require",
    re: /\b(?:const|let|var)\s+([\w$]+|\{[\w$\s,:]*\})\s*=\s*(?:await\s+)?(?:require|import)\(\s*["']([^"']+)["']\s*\)/dg,
  },
  {
    kind: "side-effect",
    re: /\bimport\s*\(?\s*["']([^"']+)["']\s*\)?/dg,
    clauseless: true,
  },
  {
    kind: "side-effect",
    re: /\brequire\(\s*["']([^"']+)["']\s*\)/dg,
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
/** The globals of a browser that Node lacks and that code in an answer calls, extends or reads. */
const BROWSER_GLOBALS = [
  "Audio",
  "AudioContext",
  "CSSStyleSheet",
  "ClipboardEvent",
  "ClipboardItem",
  "DOMParser",
  "DOMRect",
  "DataTransfer",
  "Document",
  "DocumentFragment",
  "DragEvent",
  "Element",
  "EventSource",
  "FileReader",
  "FocusEvent",
  "Image",
  "ImageData",
  "InputEvent",
  "IntersectionObserver",
  "KeyboardEvent",
  "MediaRecorder",
  "MediaStream",
  "MouseEvent",
  "MutationObserver",
  "Node",
  "Notification",
  "OffscreenCanvas",
  "PointerEvent",
  "PopStateEvent",
  "Range",
  "ResizeObserver",
  "SharedWorker",
  "SubmitEvent",
  "TouchEvent",
  "WheelEvent",
  "Window",
  "Worker",
  "XMLHttpRequest",
  "XMLSerializer",
];
const BROWSER_ELEMENT_RE = /^(?:HTML|SVG)\w*Element$/;
const GLOBALS = new Set([
  ...Object.getOwnPropertyNames(globalThis),
  ...TYPE_UTILITIES,
  ...BROWSER_GLOBALS,
]);

/**
 * A line of code. One of a diff is `added` or is there for context only.
 * @typedef {object} SourceLine
 * @property {string} text
 * @property {number} line Its number in the original text.
 * @property {boolean} added
 */

/**
 * @typedef {object} Source
 * @property {string} text
 * @property {SourceLine[]} lines The lines `text` joins.
 */

/**
 * @typedef {object} NamedBinding
 * @property {string} imported
 * @property {string} local
 * @property {number} index Where the name starts in the list that holds it.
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
 * Blanks the comments of `code`, so every other character keeps its place.
 * @param {string} code
 * @returns {string}
 */
export function blankComments(code) {
  return code.replace(STRING_OR_COMMENT_RE, (match) =>
    match.startsWith("/") ? blank(match) : match,
  );
}

/**
 * Blanks the strings of `code`, and of a template all but the code in it.
 * @param {string} code
 * @returns {string}
 */
function blankStrings(code) {
  return code.replace(STRING_RE, (match) =>
    match.replace(INTERPOLATION_RE, (_, inner) =>
      inner === undefined ? " " : `  ${inner} `,
    ),
  );
}

/**
 * Maps an offset in `source.text` to the line it came from.
 * @param {Source} source
 * @returns {(index: number) => SourceLine}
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
 * @param {SourceLine[]} lines
 * @returns {Source}
 */
function sourceOf(lines) {
  return { text: lines.map((entry) => entry.text).join("\n"), lines };
}

/**
 * What a line of a unified diff leaves in the new file: nothing for a removed
 * line, and a `;` for a header, so that no statement spans two hunks.
 * @param {string} text
 * @param {number} line
 * @returns {SourceLine[]}
 */
function newSide(text, line) {
  if (/^\+(?!\+\+)/.test(text))
    return [{ text: text.slice(1), line, added: true }];
  if (/^[-\\]/.test(text)) return [];
  const header = /^(?:@@|\+\+\+|diff )/.test(text);
  return [{ text: header ? ";" : text.replace(/^ /, ""), line, added: false }];
}

/**
 * @param {string} text
 * @returns {{ code: Source, prose: Source }}
 */
function splitMarkdown(text) {
  /** @type {{ marker: string, diff: boolean } | null} */
  let open = null;
  /** @type {SourceLine[]} */
  const code = [];
  /** @type {SourceLine[]} */
  const prose = [];
  for (const [index, content] of text.split("\n").entries()) {
    const line = index + 1;
    const [, marker, info] = FENCE_RE.exec(content) ?? [];
    if (open === null) {
      if (marker) open = { marker, diff: info === "diff" };
      prose.push({ text: content, line, added: true });
    } else if (marker?.startsWith(open.marker) && content.trim() === marker) {
      open = null;
      prose.push({ text: content, line, added: true });
    } else if (open.diff) code.push(...newSide(content, line));
    else code.push({ text: content, line, added: true });
  }
  return { code: sourceOf(code), prose: sourceOf(prose) };
}

/**
 * @param {string} text
 * @returns {{ code: Source, prose: Source }}
 */
function splitDiff(text) {
  const lines = text
    .split("\n")
    .flatMap((line, index) => newSide(line, index + 1));
  return { code: sourceOf(lines), prose: sourceOf([]) };
}

/**
 * @param {string} list
 * @param {string | RegExp} separator
 * @returns {NamedBinding[]}
 */
function parseNamed(list, separator) {
  return [...list.matchAll(/[^\s,][^,]*/g)].map((match) => {
    const [imported, local] = match[0]
      .replace(/^type\s+/, "")
      .split(separator)
      .map((part) => part.trim());
    return { imported, local: local || imported, index: match.index };
  });
}

/**
 * The names a clause imports and those it binds. A `default` is bound only,
 * like a default import.
 * @param {string} clause
 * @param {string} kind
 * @returns {{ names: NamedBinding[], bound: string[] }}
 */
function parseClause(clause, kind) {
  const separator = kind === "require" ? ":" : /\s+as\s+/;
  const braces = /\{([^}]*)\}/.exec(clause);
  const named = braces
    ? parseNamed(braces[1], separator).map((name) => ({
        ...name,
        index: braces.index + 1 + name.index,
      }))
    : [];
  const rest = clause.replace(/\{[^}]*\}/, "");
  const namespace = rest.match(/\*\s*as\s+([\w$]+)/)?.[1];
  const plain = rest.replace(/\*\s*as\s+[\w$]+/, "").match(/[\w$]+/)?.[0];
  const unchecked = [plain, namespace].filter(isText);
  return {
    names: named.filter((name) => name.imported !== "default"),
    bound: [...named.map((name) => name.local), ...unchecked],
  };
}

/**
 * The imports of the added lines: a whole import when the line that names its
 * module is added, else the names added to it.
 * @param {Source} source
 * @returns {{ imports: ImportStatement[], remaining: string }}
 */
function extractImports(source) {
  const lineAt = lineFinder(source);
  let text = blankComments(source.text);
  /** @type {(ImportStatement & { index: number })[]} */
  const found = [];
  for (const { kind, re, clauseless } of IMPORT_PATTERNS) {
    for (const match of text.matchAll(re)) {
      const [clauseAt, specifierAt] = clauseless
        ? [0, match.indices[1][0]]
        : [match.indices[1][0], match.indices[2][0]];
      const { names, bound } = clauseless
        ? { names: [], bound: [] }
        : parseClause(match[1], kind);
      const whole = lineAt(specifierAt).added;
      const added = names.filter(
        (name) => whole || lineAt(clauseAt + name.index).added,
      );
      if (!whole && !added.length) continue;
      found.push({
        index: match.index,
        specifier: clauseless ? match[1] : match[2],
        kind,
        line: lineAt(match.index).line,
        names: added,
        bound,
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
      line: lineAt(index).line,
    }));
}

/**
 * @param {Source} code
 * @param {string} remaining
 * @returns {ApiReference[]}
 */
function codeReferences(code, remaining) {
  const lineAt = lineFinder(code);
  const text = blankStrings(remaining);
  return REFERENCE_PATTERNS.flatMap((re) =>
    [...text.matchAll(re)]
      .map((match) => ({ name: match[1], ...lineAt(match.index) }))
      .filter(({ added }) => added)
      .map(({ name, line }) => ({ name, line })),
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
      !BROWSER_ELEMENT_RE.test(candidate.name) &&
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
 * without importing them. Names declared in the text itself, the globals of
 * Node and of browsers and TypeScript utility types are left out, and so is what
 * comments and strings hold.
 *
 * `mode` is `diff` when the text is a unified diff (added lines only, imports
 * only; an unchanged line serves to read an import that a line adds to) and
 * `markdown` otherwise (code fences, inline code and imports; a `diff` fence
 * counts for the lines it adds).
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
