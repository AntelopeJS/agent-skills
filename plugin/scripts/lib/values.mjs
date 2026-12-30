/**
 * Whether `value` is a string.
 * @param {unknown} value
 * @returns {value is string}
 */
export function isText(value) {
  return typeof value === "string";
}

/**
 * Whether `value` is a non-null object, an array included.
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
export function isRecord(value) {
  return typeof value === "object" && value !== null;
}

/**
 * Splits a `name@version` spec, keeping a leading scope `@` in the name.
 * @param {string} input
 * @returns {{ name: string, version: string | undefined }}
 */
export function splitSpec(input) {
  const at = input.lastIndexOf("@");
  return at > 0
    ? { name: input.slice(0, at), version: input.slice(at + 1) }
    : { name: input, version: undefined };
}

/**
 * Pads columns of a text table to the widest cell in each column.
 * @param {string[][]} rows
 * @returns {string}
 */
export function renderTable(rows) {
  const widths = rows[0].map((_, column) =>
    Math.max(...rows.map((row) => row[column].length)),
  );
  return rows
    .map((row) =>
      row
        .map((cell, column) => cell.padEnd(widths[column]))
        .join("  ")
        .trimEnd(),
    )
    .join("\n");
}

/**
 * Whether `value` is callable.
 * @param {unknown} value
 * @returns {value is (...args: never[]) => unknown}
 */
export function isCallable(value) {
  return typeof value === "function";
}

/**
 * Orders strings by UTF-16 code unit, the order `Array.prototype.sort` gives without a comparator.
 * @param {string} left
 * @param {string} right
 * @returns {number}
 */
export function compareText(left, right) {
  if (left < right) return -1;
  return left > right ? 1 : 0;
}
