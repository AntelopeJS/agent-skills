import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";

import { MATRIX } from "../scripts/lib/matrix.mjs";
import {
  listTasks,
  readAnswer,
  readManifest,
  readRequest,
  requestFile,
  writeAnswer,
  writeRun,
} from "../scripts/lib/requests.mjs";
import {
  caseOf,
  makeTempDir,
  removeDir,
  skillOf,
  writeFile,
  writeJson,
} from "./helpers.mjs";
import { exists, readText } from "./helpers/read.mjs";

/** @typedef {import("../scripts/lib/requests.mjs").RunTask} RunTask */

/** @type {string} */
let dir;

beforeEach(() => {
  dir = join(makeTempDir(), "run");
});

afterEach(() => {
  removeDir(join(dir, ".."));
});

const SKILLS = [skillOf("dms-pages"), skillOf("dms-mailing")];
const CASES = [
  caseOf("pages", ["dms-pages"], { expect: { mustMention: ["Table"] } }),
  caseOf("mail", ["dms-mailing"], { expect: { behaviour: "asks-first" } }),
  caseOf("gone", ["dms-removed"], { expect: { mustMention: ["X"] } }),
  caseOf("plain", ["dms-pages"]),
];

/** @param {import("../scripts/lib/requests.mjs").RunOptions} [options] */
function prepare(options) {
  return writeRun({
    dir,
    cases: CASES,
    skills: SKILLS,
    models: MATRIX.slice(0, 2),
    options,
  });
}

void test("one trigger request and two answers requests per case and model, none for a case whose skills are absent", () => {
  const manifest = prepare();

  const tasks = listTasks(manifest);

  assert.equal(tasks.length, 2 * (3 + 2 * 2));
  assert.equal(
    tasks.some((task) => task.caseId === "gone"),
    false,
  );
  assert.deepEqual(
    tasks.filter((task) => task.caseId === "plain").map((task) => task.mode),
    ["trigger", "trigger"],
  );
  assert.ok(exists(requestFile(dir, tasks[0])));
});

void test("the trigger request lists every skill and the answers request loads only the expected ones", () => {
  const manifest = prepare();
  const model = manifest.models[0].id;

  const trigger = readRequest(dir, {
    model,
    mode: "trigger",
    caseId: "pages",
    run: 1,
  });
  const answers = readRequest(dir, {
    model,
    mode: "answers",
    caseId: "pages",
    run: 1,
  });

  assert.match(trigger.system, /- dms-mailing: dms-mailing description/);
  assert.deepEqual(trigger.schema.properties.skills.items.enum, [
    "dms-pages",
    "dms-mailing",
  ]);
  assert.match(answers.system, /Body of dms-pages/);
  assert.doesNotMatch(answers.system, /Body of dms-mailing/);
});

void test("the without-skills variant keeps the cases and loads nothing", () => {
  const manifest = prepare({ modes: ["answers"], withSkills: false });
  /** @type {RunTask} */
  const task = {
    model: manifest.models[0].id,
    mode: "answers",
    caseId: "pages",
    run: 2,
  };

  assert.equal(listTasks(manifest).length, 2 * 2 * 2);
  assert.doesNotMatch(readRequest(dir, task).system, /<skill /);
});

void test("answers round-trip and a missing answer reads as undefined", () => {
  const manifest = prepare();
  const task = listTasks(manifest)[0];

  assert.equal(readAnswer(dir, task), undefined);
  writeAnswer(dir, task, "text");
  assert.equal(readAnswer(dir, task), "text");
});

void test("a run replaces an earlier run only, never a directory or a file of the user's (a removal of whatever is at the path fails)", () => {
  const notes = join(dir, "src", "notes.txt");
  writeFile(notes, "mine\n");
  assert.throws(() => prepare(), /holds files that are not an eval run/);
  writeJson(join(dir, "manifest.json"), { version: 1, name: "my app" });
  assert.throws(() => prepare(), /holds files that are not an eval run/);
  assert.equal(readText(notes), "mine\n");

  dir = join(dir, "..", "file");
  writeFile(dir, "mine\n");
  assert.throws(() => prepare(), /holds files that are not an eval run/);
  assert.equal(readText(dir), "mine\n");

  dir = join(dir, "..", "rerun");
  const [task] = listTasks(prepare());
  writeAnswer(dir, task, "old");
  prepare();
  assert.equal(readAnswer(dir, task), undefined);
});

void test("a run that holds a file of the user's is refused, named and kept (a check of the manifest alone deletes it)", () => {
  const [task] = listTasks(prepare());
  writeAnswer(dir, task, "old");
  writeJson(join(dir, task.model, "executor.json"), {});
  for (const mine of ["notes.md", "src/a.ts", `${task.model}/trigger/me.txt`]) {
    writeFile(join(dir, mine), "mine\n");
    assert.throws(() => prepare(), new RegExp(RegExp.escape(mine)));
    assert.equal(readText(join(dir, mine)), "mine\n");
    removeDir(join(dir, mine));
  }

  prepare();
  assert.equal(readAnswer(dir, task), undefined);
});

void test("a directory without a manifest is refused", () => {
  assert.throws(() => readManifest(dir), /holds no manifest.json/);
});
