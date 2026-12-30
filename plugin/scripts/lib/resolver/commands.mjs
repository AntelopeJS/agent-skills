import { readFileSync } from "node:fs";
import { isRecord, isText, splitSpec } from "../values.mjs";
import {
  candidateFullNames,
  candidateScopes,
  discoverDmsHosts,
  discoverInterfaces,
  findLocalInterface,
  findLocalPackage,
} from "./discovery.mjs";
import {
  listVersions,
  npm,
  npmErrText,
  resolvePackageEntry,
} from "./registry.mjs";
import {
  DMS_EXTRA_HOSTS,
  OFFLINE,
  PKG_PREFIX,
  SHORT_PREFIX,
  fail,
  nameOf,
  shortName,
  warn,
} from "./support.mjs";
import { dmsGroups, exportedSymbols } from "./surface.mjs";
import { parseDmsSpec, resolveTarget } from "./targets.mjs";

/**
 * @typedef {import("./support.mjs").PackageEntry} PackageEntry
 */

/**
 * @typedef {import("./targets.mjs").Target} Target
 */

/**
 * @typedef {object} ListRow One interface in the `list` output.
 * @property {string} name
 * @property {string} package
 * @property {unknown} version
 * @property {unknown} description
 * @property {string} source
 */

/** The most results the npm registry returns for one search; npm asks for 20 by default. */
const SEARCH_LIMIT = 250;

/**
 * @returns {Map<string, PackageEntry>}
 */
function dmsHostsForListing() {
  const hosts = new Map(discoverDmsHosts());
  if (!OFFLINE) {
    for (const name of DMS_EXTRA_HOSTS) {
      if (hosts.has(name)) continue;
      try {
        hosts.set(name, resolvePackageEntry(name, undefined));
      } catch (e) {
        warn(`could not list host package ${name} (${npmErrText(e)}).`);
      }
    }
  }
  return hosts;
}

/**
 * @returns {Map<string, ListRow>}
 */
function localRows() {
  /** @type {Map<string, ListRow>} */
  const byKey = new Map();
  for (const { pkg } of discoverInterfaces().values()) {
    const name = nameOf(pkg);
    byKey.set(name, {
      name: shortName(name),
      package: name,
      version: pkg.version,
      description: pkg.description ?? "",
      source: "local",
    });
  }
  return byKey;
}

/**
 * @param {Map<string, ListRow>} byKey
 * @param {string} prefix
 * @returns {void}
 */
function addNpmRows(byKey, prefix) {
  const results = npm([
    "search",
    prefix,
    "--searchlimit",
    String(SEARCH_LIMIT),
  ]);
  if (!Array.isArray(results) && !isText(results))
    throw new TypeError("npm search printed no list of packages");
  for (const r of Array.isArray(results) ? results : []) {
    if (
      !isRecord(r) ||
      !isText(r.name) ||
      !r.name.startsWith(prefix) ||
      byKey.has(r.name)
    )
      continue;
    byKey.set(r.name, {
      name: shortName(r.name),
      package: r.name,
      version: isText(r.version) ? r.version : "",
      description: isText(r.description) ? r.description : "",
      source: "npm",
    });
  }
}

/**
 * Adds the interface packages the registry lists for the public scope, then for
 * every discovered scope. The public search failing is warned about; a scope
 * whose registry does not support search is skipped, since local discovery is
 * then the only source.
 * @param {Map<string, ListRow>} byKey
 * @returns {void}
 */
function addNpmListing(byKey) {
  try {
    addNpmRows(byKey, PKG_PREFIX);
  } catch (e) {
    warn(`npm search failed (${npmErrText(e)}).`);
  }
  for (const scope of candidateScopes().slice(1)) {
    try {
      addNpmRows(byKey, `${scope}/${SHORT_PREFIX}`);
    } catch {}
  }
}

/**
 * @returns {ListRow[]}
 */
function hostRows() {
  /** @type {ListRow[]} */
  const dms = [];
  for (const [host, entry] of dmsHostsForListing()) {
    for (const g of dmsGroups(entry)) {
      dms.push({
        name: `${host}/${g.sub}`,
        package: host,
        version: entry.pkg.version,
        description: `host interface (${g.name})`,
        source: "dms",
      });
    }
  }
  return dms;
}

/**
 * @param {ListRow[]} rows
 * @param {ListRow[]} dms
 * @returns {void}
 */
function printRows(rows, dms) {
  for (const r of rows) {
    console.log(
      `${r.name.padEnd(26)} ${(r.version ? `v${String(r.version)}` : "").padEnd(9)} ${String(r.description)}`,
    );
  }
  if (dms.length) {
    console.log("\nHost-package interfaces (import path):");
    for (const r of dms)
      console.log(`  ${r.name.padEnd(52)} ${String(r.description)}`);
  }
}

/**
 * @param {boolean} json
 * @returns {void}
 */
export function cmdList(json) {
  const byKey = localRows();
  if (!OFFLINE) addNpmListing(byKey);
  const dms = hostRows();
  const rows = [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name));
  dms.sort((a, b) => a.name.localeCompare(b.name));
  if (json) return console.log(JSON.stringify([...rows, ...dms], null, 2));
  printRows(rows, dms);
}

/**
 * The version listing of a target; empty when the lookup fails.
 * @param {Target} target
 * @returns {{ versions: string[], latest: string | null }}
 */
function bestEffortVersions(target) {
  try {
    return listVersions(
      nameOf(target.entry.pkg),
      target.entry.remote ? null : target.entry,
    );
  } catch {
    return { versions: [], latest: null };
  }
}

/**
 * Shows an interface; its version listing is best-effort and left empty when it fails.
 * @param {string} input
 * @param {boolean} json
 * @returns {void}
 */
export function cmdShow(input, json) {
  const target = resolveTarget(input);
  const host = parseDmsSpec(input);
  if (host && !target.parts.length)
    fail(`${nameOf(target.entry.pkg)} has no interface '${host.interfaceSub}'`);
  const subs = target.parts.map((s) => ({
    ...s,
    symbols: exportedSymbols(s.dts),
  }));
  const versionInfo = bestEffortVersions(target);
  const data = {
    name: target.displayName,
    package: nameOf(target.entry.pkg),
    version: target.entry.pkg.version,
    description: target.entry.pkg.description ?? "",
    source: target.entry.remote ? "npm" : "local",
    location: target.entry.dir,
    latest: versionInfo.latest,
    availableVersions: versionInfo.versions,
    subpaths: subs.map((s) => ({ import: s.import, symbols: s.symbols })),
  };
  if (json) return console.log(JSON.stringify(data, null, 2));

  console.log(
    `${data.name}  (${data.package} v${String(data.version)}${data.source === "npm" ? ", npm" : ""})`,
  );
  if (data.description) console.log(data.description);
  console.log(
    `${data.source === "npm" ? "cached" : "location"}: ${data.location}`,
  );
  if (data.latest) console.log(`latest: v${data.latest}`);
  if (data.availableVersions.length) {
    console.log(
      `versions: ${data.availableVersions.map((v) => `v${v}`).join(", ")}`,
    );
  }
  console.log("\nexport surface:");
  for (const s of data.subpaths) {
    console.log(`\n  import "${s.import}"`);
    for (const sym of s.symbols)
      console.log(`    ${sym.kind.padEnd(9)} ${sym.name}`);
    if (!s.symbols.length) console.log("    (no top-level declarations found)");
  }
  console.log(
    `\nFull signatures: resolve-interface.mjs contract ${input} [subpath]`,
  );
}

/**
 * @param {string} input
 * @param {string | undefined} subpath
 * @returns {void}
 */
export function cmdContract(input, subpath) {
  const target = resolveTarget(input);
  const want = (subpath ?? target.defaultSubpath ?? ".").replace(/^\.\//, "");
  const match = target.findPart(want);
  if (!match) {
    const avail = target.parts.map((s) => s.subpath).join(", ");
    fail(`No subpath '${want}' for ${target.displayName}. Available: ${avail}`);
  }
  process.stdout.write(`// ${match.import}\n// ${match.dts}\n\n`);
  process.stdout.write(readFileSync(match.dts, "utf8"));
}

/**
 * @param {string} input
 * @returns {void}
 */
export function cmdVersions(input) {
  const dms = parseDmsSpec(input);
  /** @type {string} */
  let fullName;
  /** @type {PackageEntry | null | undefined} */
  let localEntry;
  if (dms) {
    fullName = splitSpec(dms.pkgSpec).name;
    localEntry = findLocalPackage(fullName);
  } else {
    const { name: rawName } = splitSpec(input);
    localEntry = findLocalInterface(rawName);
    if (localEntry) {
      fullName = nameOf(localEntry.pkg);
    } else {
      const t = resolveTarget(input);
      fullName = nameOf(t.entry.pkg);
      localEntry = t.entry.remote ? null : t.entry;
    }
  }
  /** @type {{ versions: string[], latest: string | null }} */
  let info;
  try {
    info = listVersions(fullName, localEntry);
  } catch (e) {
    fail(`could not list versions for ${fullName}: ${npmErrText(e)}`);
  }
  if (localEntry) console.log(`installed: v${String(localEntry.pkg.version)}`);
  if (info.latest) console.log(`latest:    v${info.latest}`);
  console.log(
    info.versions.length
      ? info.versions.map((v) => `v${v}`).join("\n")
      : "(no versions found)",
  );
}

/**
 * The registry manifest of an interface, from the `main` branch; null when it
 * holds none. Throws when the registry gives no such answer.
 * @param {string} name
 * @returns {Promise<unknown>}
 */
async function fetchRegistryManifest(name) {
  const url = `https://raw.githubusercontent.com/AntelopeJS/interfaces/main/interfaces/${name}/manifest.json`;
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (res.ok) return await res.json();
  if (res.status !== 404)
    throw new Error(`the registry answered ${res.status}`);
  return null;
}

/**
 * @param {string} input
 * @returns {Promise<void>}
 */
export async function cmdImplementations(input) {
  let hostOwner = parseDmsSpec(input) ? "a host package" : null;
  const { name: rawName } = splitSpec(input);
  const local = hostOwner ? null : findLocalInterface(rawName);
  if (!hostOwner && !local) {
    const hit = [...discoverDmsHosts().values()].find((entry) =>
      dmsGroups(entry).some((g) => g.name === rawName),
    );
    if (hit) hostOwner = nameOf(hit.pkg);
  }
  if (hostOwner) {
    console.log(
      `'${input}' is a host-package interface (a subpath of ${hostOwner}). Implementations are\n` +
        `not tracked in the AntelopeJS interfaces registry — a host interface is provided by its\n` +
        `host module directly (antelopeJs.implements in that module's package.json).`,
    );
    return;
  }
  const name = shortName(
    local ? nameOf(local.pkg) : candidateFullNames(rawName)[0],
  );

  /** @type {unknown} */
  let m;
  try {
    if (OFFLINE) throw new Error("offline");
    m = await fetchRegistryManifest(name);
  } catch (e) {
    fail(
      `could not look up the implementations of ${name} (${npmErrText(e)}); it may have some`,
    );
  }
  if (m)
    return console.log(
      JSON.stringify((isRecord(m) ? m.modules : undefined) ?? m, null, 2),
    );
  console.log(
    `No manifest found for ${name}. Implementing modules are listed in the registry at\n` +
      `  AntelopeJS/interfaces.git -> interfaces/${name}/manifest.json\n` +
      `Resolve unresolved imports (and pick a provider) with: ajs project modules install`,
  );
}
