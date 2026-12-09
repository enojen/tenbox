import { afterEach, beforeEach, expect, test } from "bun:test";
import { tenbox } from "../test/cli.ts";
import { makeTempProject, type TempProject } from "../test/tempProject.ts";
import {
  type FakeTenport,
  startFakeTenport,
  TASK_COMMENT,
  TASK_DESCRIPTION,
  TASK_TITLE,
  TENPORT_TOKEN,
} from "../test/tenport.ts";

const USAGE_EXIT = 2;
const FAILURE_EXIT = 1;
const HTTP_NOT_FOUND = 404;

let project: TempProject;
let tenport: FakeTenport;
let env: Record<string, string>;

beforeEach(async () => {
  project = await makeTempProject({ "tenbox.yaml": "project: demo\nid: k7f3qa\n" });
  tenport = startFakeTenport();
  env = { TENPORT_URL: tenport.url, TENPORT_TOKEN };
});

afterEach(async () => {
  tenport.stop();
  await project.remove();
});

test("task show reads the task from Tenport with the project id of tenbox.yaml", async () => {
  const run = await tenbox(["task", "show", "42"], project.mainDir, env);

  expect(run.exitCode).toBe(0);
  expect(run.json).toEqual({
    ok: true,
    task: "42",
    title: TASK_TITLE,
    description: TASK_DESCRIPTION,
    url: "https://github.com/enojen/demo/issues/42",
    comments: [TASK_COMMENT],
  });
  expect(tenport.requests()).toMatchObject([
    { method: "GET", path: "/tasks/42", authorization: `Bearer ${TENPORT_TOKEN}` },
  ]);
});

test("without Tenport it is no-tenport", async () => {
  const run = await tenbox(["task", "show", "42"], project.mainDir, { TENPORT_URL: "" });

  expect(run.exitCode).toBe(FAILURE_EXIT);
  expect(run.json).toMatchObject({ ok: false, code: "no-tenport" });
});

test("a failed answer of Tenport is an http error", async () => {
  tenport.answerNext(HTTP_NOT_FOUND);

  const run = await tenbox(["task", "show", "42"], project.mainDir, env);

  expect(run.exitCode).toBe(FAILURE_EXIT);
  expect(run.json).toMatchObject({ ok: false, code: "http" });
  expect(String(run.json.error)).toContain("HTTP 404");
});

test("task without show and an id is a usage error", async () => {
  const withoutId = await tenbox(["task", "show"], project.mainDir, env);
  const otherAction = await tenbox(["task", "read", "42"], project.mainDir, env);

  expect([withoutId.exitCode, otherAction.exitCode]).toEqual([USAGE_EXIT, USAGE_EXIT]);
});
