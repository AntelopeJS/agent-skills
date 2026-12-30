import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";

import { parseFrontmatter } from "../scripts/lib/frontmatter.mjs";
import { loadCorpus } from "../scripts/lib/corpus.mjs";
import { corpusOptions } from "../scripts/lib/eval-options.mjs";
import {
  makeTempDir,
  writeFile,
  writeJson,
  writeSkillPackage,
  writeAntelopeConfig,
  link,
} from "./helpers.mjs";

/** @type {string} */
let root;

beforeEach(() => {
  root = makeTempDir();
});

/**
 * @param {string} dir
 * @param {string} frontmatter
 */
function writeSkill(dir, frontmatter) {
  writeFile(join(dir, "SKILL.md"), `---\n${frontmatter}\n---\nBody.\n`);
}

void test("frontmatter keeps plain, quoted and folded values", () => {
  const text = [
    "---",
    "name: dms-pages",
    'description: "Declares pages: forms, tables."',
    "summary: >-",
    "  First line",
    "  second line",
    "---",
    "# Body",
  ].join("\n");

  const { data, body } = parseFrontmatter(text);

  assert.equal(data.name, "dms-pages");
  assert.equal(data.description, "Declares pages: forms, tables.");
  assert.equal(data.summary, "First line second line");
  assert.equal(body, "# Body");
});

void test("a file without frontmatter yields no data", () => {
  assert.deepEqual(parseFrontmatter("# Title\n").data, {});
});

void test("loads every SKILL.md under explicit directories, a skill dir or a parent of skill dirs", async () => {
  writeSkill(
    join(root, "pack", "skills", "dms-pages"),
    "name: dms-pages\ndescription: Builds pages.",
  );
  writeSkill(
    join(root, "pack", "skills", "dms-auth"),
    "name: dms-auth\ndescription: Wires auth.",
  );
  writeSkill(join(root, "single"), "name: lone\ndescription: Alone.");

  const corpus = await loadCorpus({
    dirs: [join(root, "pack"), join(root, "single")],
  });

  assert.deepEqual(corpus.skills.map((s) => s.name).sort(), [
    "dms-auth",
    "dms-pages",
    "lone",
  ]);
  const pages = corpus.skills.find((s) => s.name === "dms-pages");
  assert.ok(pages);
  assert.equal(pages.description, "Builds pages.");
  assert.match(pages.content, /Body\./);
});

void test("falls back to the directory name when the frontmatter has no name", async () => {
  writeSkill(join(root, "skills", "unnamed"), "description: No name.");

  const corpus = await loadCorpus({ dirs: [join(root, "skills")] });

  assert.equal(corpus.skills[0].name, "unnamed");
});

void test("keeps the first skill of a name and reports the duplicate", async () => {
  writeSkill(join(root, "a", "dms"), "name: dms\ndescription: First.");
  writeSkill(join(root, "b", "dms"), "name: dms\ndescription: Second.");

  const corpus = await loadCorpus({ dirs: [join(root, "a"), join(root, "b")] });

  assert.equal(corpus.skills.length, 1);
  assert.equal(corpus.skills[0].description, "First.");
  assert.equal(corpus.duplicates.length, 1);
});

void test("discovers package-shipped skills of a project like the sync does", async () => {
  writeAntelopeConfig(root);
  const store = join(
    root,
    "node_modules",
    ".pnpm",
    "dms",
    "node_modules",
    "@antelopejs",
    "dms",
  );
  writeSkillPackage(store, "@antelopejs/dms", ["dms", "dms-pages"]);
  link(store, join(root, "node_modules", "@antelopejs", "dms"));
  writeSkillPackage(
    join(root, ".antelope", "cache", "@antelopejs", "dms-mailing"),
    "@antelopejs/dms-mailing",
    ["dms-mailing"],
  );

  const corpus = await loadCorpus({ project: root });

  assert.deepEqual(corpus.skills.map((s) => s.name).sort(), [
    "dms",
    "dms-mailing",
    "dms-pages",
  ]);
});

void test("a directory that is not an AntelopeJS project contributes nothing", async () => {
  const corpus = await loadCorpus({ project: root });

  assert.deepEqual(corpus.skills, []);
});

void test("reads the skills a fetched package declares", async () => {
  const fetched = join(root, "fetched", "package");
  writeSkillPackage(fetched, "@antelopejs/dms-media", ["dms-media"]);
  /** @type {string[]} */
  const requested = [];

  const corpus = await loadCorpus({
    packages: ["@antelopejs/dms-media@latest"],
    fetch: (spec) => {
      requested.push(spec);
      return Promise.resolve(fetched);
    },
  });

  assert.deepEqual(requested, ["@antelopejs/dms-media@latest"]);
  assert.deepEqual(
    corpus.skills.map((s) => s.name),
    ["dms-media"],
  );
});

/** @type {Record<string, (dir: string) => void>} */
const WAYS_OUT = {
  "a declared path": (dir) =>
    writeJson(join(dir, "package.json"), {
      name: "@acme/kit",
      antelopeJs: { skills: ["../outside"] },
    }),
  "a link as its skills folder": (dir) =>
    link(join(root, "outside"), join(dir, "skills")),
  "a link as a skill folder": (dir) =>
    link(join(root, "outside", "far"), join(dir, "skills", "far")),
  "a link as a SKILL.md": (dir) =>
    link(
      join(root, "outside", "far", "SKILL.md"),
      join(dir, "skills", "far", "SKILL.md"),
    ),
};

for (const [route, prepare] of Object.entries(WAYS_OUT))
  void test(`refuses a fetched package that leads outside its folder by ${route}`, async () => {
    const dir = join(root, "package");
    writeSkill(join(root, "outside", "far"), "name: far");
    writeSkillPackage(dir, "@acme/kit", []);
    prepare(dir);

    await assert.rejects(
      loadCorpus({
        packages: ["@acme/kit"],
        fetch: () => Promise.resolve(dir),
      }),
      /^Error: @acme\/kit: .*far leads outside the package\.$/,
    );
  });

void test(
  "fetches every package before waiting on any of them",
  { timeout: 2000 },
  async () => {
    const specs = ["@antelopejs/first@latest", "@antelopejs/second@latest"];
    writeSkillPackage(join(root, specs[0]), "first", ["one"]);
    writeSkillPackage(join(root, specs[1]), "second", ["two"]);
    /** @type {(() => void)[]} */
    const pending = [];

    const corpus = await loadCorpus({
      packages: specs,
      fetch: (spec) =>
        new Promise((resolveFetch) => {
          pending.push(() => resolveFetch(join(root, spec)));
          if (pending.length === specs.length)
            for (const done of pending.reverse()) done();
        }),
    });

    assert.deepEqual(
      corpus.skills.map((s) => s.name),
      ["one", "two"],
    );
  },
);

void test("reads only the listed skills of a repository's .agents/skills", async () => {
  const checkout = join(root, "repo-skills");
  writeSkill(
    join(checkout, "verify-changes"),
    "name: verify-changes\ndescription: Checks.",
  );
  writeSkill(join(checkout, "unslop"), "name: unslop\ndescription: Prose.");
  /** @type {string[]} */
  const requested = [];

  const corpus = await loadCorpus({
    repoSkills: [{ repo: "AntelopeJS/redis", skill: "verify-changes" }],
    fetchRepo: (url) => {
      requested.push(url);
      return Promise.resolve(checkout);
    },
  });

  assert.deepEqual(requested, ["https://github.com/AntelopeJS/redis.git"]);
  assert.deepEqual(
    corpus.skills.map((s) => s.name),
    ["verify-changes"],
  );
});

void test("fails on a listed repository skill the repository lacks", async () => {
  await assert.rejects(
    loadCorpus({
      repoSkills: [{ repo: "AntelopeJS/redis", skill: "verify-module" }],
      fetchRepo: () => Promise.resolve(join(root, "empty")),
    }),
    /AntelopeJS\/redis has no \.agents\/skills\/verify-module\/SKILL\.md/,
  );
});

void test("fetches a repository once for all its listed skills", async () => {
  const checkout = join(root, "repo-skills");
  writeSkill(join(checkout, "verify-a"), "name: verify-a\ndescription: A.");
  writeSkill(join(checkout, "verify-b"), "name: verify-b\ndescription: B.");
  /** @type {string[]} */
  const requested = [];

  const corpus = await loadCorpus({
    repoSkills: [
      { repo: "AntelopeJS/dms", skill: "verify-a" },
      { repo: "AntelopeJS/dms", skill: "verify-b" },
    ],
    fetchRepo: (url) => {
      requested.push(url);
      return Promise.resolve(checkout);
    },
  });

  assert.deepEqual(requested, ["https://github.com/AntelopeJS/dms.git"]);
  assert.deepEqual(
    corpus.skills.map((s) => s.name),
    ["verify-a", "verify-b"],
  );
});

void test("fails on a listed repository skill whose frontmatter names another skill", async () => {
  const checkout = join(root, "repo-skills");
  writeSkill(
    join(checkout, "verify-dms"),
    "name: verify-dashboard\ndescription: Checks.",
  );

  await assert.rejects(
    loadCorpus({
      repoSkills: [{ repo: "AntelopeJS/dms", skill: "verify-dms" }],
      fetchRepo: () => Promise.resolve(checkout),
    }),
    /AntelopeJS\/dms names \.agents\/skills\/verify-dms otherwise/,
  );
});

void test("frontmatter joins a plain or quoted value that runs over several lines (a reader of the first line only fails)", () => {
  const { data } = parseFrontmatter(
    [
      "---",
      "description: Use when the",
      "  user wants a page.",
      "summary:",
      "  Starts on the next line.",
      'quoted: "one',
      '  two"',
      "tools:",
      "  - Bash(ls)",
      "name: dms-pages",
      "---",
      "",
    ].join("\n"),
  );

  assert.deepEqual(data, {
    description: "Use when the user wants a page.",
    summary: "Starts on the next line.",
    quoted: "one two",
    tools: "",
    name: "dms-pages",
  });
});

void test("a project whose packages clash is refused with the reason (an error that names only the command fails)", async () => {
  writeAntelopeConfig(root);
  for (const name of ["foo", "foo-bar"])
    writeSkillPackage(join(root, "node_modules", name), name, ["foo-bar-x"]);

  await assert.rejects(
    loadCorpus({ project: root }),
    /foo-bar-x: provided by foo /,
  );
});

void test("finds a skill at any depth, and a link back up does not loop", async () => {
  const deep = join(root, "a", "b", "c", "d", "e", "f");
  writeSkill(join(deep, "low"), "name: low\ndescription: Deep.");
  link(join(root, "a"), join(deep, "up"));

  const corpus = await loadCorpus({ dirs: [root] });

  assert.deepEqual(
    corpus.skills.map((s) => s.name),
    ["low"],
  );
  assert.deepEqual(corpus.duplicates, []);
});

void test("ignores hidden directories and node_modules when walking a skill directory tree", async () => {
  writeSkill(
    join(root, "visible", "good"),
    "name: good\ndescription: Visible.",
  );
  writeSkill(join(root, ".hidden", "skip"), "name: skip\ndescription: Hidden.");
  writeSkill(
    join(root, "node_modules", "pkg", "dep"),
    "name: dep\ndescription: Dependency.",
  );

  const corpus = await loadCorpus({ dirs: [root] });

  assert.deepEqual(
    corpus.skills.map((s) => s.name),
    ["good"],
  );
});

void test("corpus skills carry name, description, dir and content", async () => {
  const skillDir = join(root, "skills", "dms-pages");
  writeSkill(skillDir, "name: dms-pages\ndescription: Builds pages.");

  const { skills } = await loadCorpus({ dirs: [join(root, "skills")] });

  assert.equal(skills.length, 1);
  assert.equal(skills[0].name, "dms-pages");
  assert.equal(skills[0].description, "Builds pages.");
  assert.equal(skills[0].dir, skillDir);
  assert.equal(skills[0].content, "Body.\n");
});

void test("corpusOptions defaults to cwd project only when no skills, packages or published option is given", () => {
  assert.equal(corpusOptions({}).project, process.cwd());
  assert.equal(corpusOptions({ skills: [root] }).project, undefined);
  assert.deepEqual(corpusOptions({ skills: [root] }).dirs, [root]);
  assert.equal(corpusOptions({ packages: "@acme/kit" }).project, undefined);
  assert.deepEqual(corpusOptions({ packages: "@acme/kit" }).packages, [
    "@acme/kit",
  ]);
  assert.equal(corpusOptions({ published: true }).project, undefined);
  assert.ok(corpusOptions({ published: true }).packages.length > 0);
});
