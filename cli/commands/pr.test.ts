import { afterEach, beforeEach, expect, test } from "bun:test";
import path from "node:path";
import { files } from "../infra/files.ts";
import { git } from "../infra/git.ts";
import { tenbox } from "../test/cli.ts";
import { makeTempProject, type TempProject } from "../test/tempProject.ts";
import {
  type FakeTenport,
  foldedTaskOf,
  PULL_REQUEST_NUMBER,
  PULL_REQUEST_URL,
  TENPORT_TOKEN,
} from "../test/tenport.ts";

const USAGE_EXIT = 2;
const FAILURE_EXIT = 1;
const HTTP_OK = 200;
const HTTP_CONFLICT = 409;

let project: TempProject;
let tenport: FakeTenport;
let taskWorktree: string;

beforeEach(async () => {
  project = await makeTempProject({ "tenbox.yaml": "project: demo\n" });
  tenport = project.tenport;
  await tenbox(["start", "T-1", "--no-claude", "--no-setup"], project.mainDir);
  taskWorktree = path.join(project.wtRoot, "demo", "T-1");
  await files.write(path.join(taskWorktree, "a.ts"), "export const a = 1;\n");
  await git.run(["add", "a.ts"], taskWorktree);
  await git.run(["commit", "-q", "-m", "a"], taskWorktree);
  tenport.requests().length = 0;
});

afterEach(async () => {
  await project.remove();
});

const pullRequests = () =>
  tenport.requests().filter((request) => request.path === "/pull-requests");

async function head(): Promise<string> {
  return await git.run(["rev-parse", "HEAD"], taskWorktree);
}

async function writeGateAtHead(): Promise<void> {
  const sha = await head();
  tenport.setFoldedTask(foldedTaskOf({ state: { gates: [sha] } }));
}

test("after a gate.passed at HEAD it asks Tenport for the PR, with no description, and prints the new draft PR", async () => {
  await writeGateAtHead();

  const run = await tenbox(["pr", "T-1"], taskWorktree);

  expect(run.exitCode).toBe(0);
  expect(run.json).toEqual({
    ok: true,
    task: "T-1",
    state: "created",
    pr: { number: PULL_REQUEST_NUMBER, url: PULL_REQUEST_URL, draft: true },
  });
  const [request] = pullRequests();
  expect(request?.method).toBe("POST");
  expect(request?.authorization).toBe(`Bearer ${TENPORT_TOKEN}`);
  expect(request?.body).toEqual({
    project: "k7f3qa",
    task: "T-1",
    ready: false,
  });
});

test("a second run with --ready updates the open PR and makes it ready", async () => {
  await writeGateAtHead();
  await tenbox(["pr", "T-1"], taskWorktree);

  const run = await tenbox(["pr", "T-1", "--ready"], taskWorktree);

  expect(run.json).toMatchObject({ state: "updated", pr: { draft: false } });
  expect(pullRequests()[1]?.body).toMatchObject({ ready: true });
});

test("pr reads the gates from the task state of Tenport, not from its events", async () => {
  await writeGateAtHead();

  const run = await tenbox(["pr", "T-1"], taskWorktree);

  expect(run.json).toMatchObject({ ok: true, state: "created" });
  const paths = tenport.requests().map((request) => request.path);
  expect(paths).toContain("/tasks/T-1/state");
  expect(paths).not.toContain("/tasks/T-1/events");
});

test("without a gate.passed it is no-gate and sends nothing", async () => {
  const run = await tenbox(["pr", "T-1"], taskWorktree);

  expect(run.exitCode).toBe(FAILURE_EXIT);
  expect(run.json).toMatchObject({ ok: false, code: "no-gate" });
  const sha = await head();
  expect(run.json.error).toContain(sha);
  expect(pullRequests()).toEqual([]);
});

test("a gate.passed at an older commit is no-gate", async () => {
  await writeGateAtHead();
  await git.run(["commit", "-q", "--allow-empty", "-m", "later"], taskWorktree);

  const run = await tenbox(["pr", "T-1"], taskWorktree);

  expect(run.json).toMatchObject({ ok: false, code: "no-gate" });
  expect(pullRequests()).toEqual([]);
});

test("a dirty task worktree is dirty-worktree, before the gate and before any request", async () => {
  await files.write(path.join(taskWorktree, "b.ts"), "export const b = 2;\n");

  const run = await tenbox(["pr", "T-1"], taskWorktree);

  expect(run.exitCode).toBe(FAILURE_EXIT);
  expect(run.json).toMatchObject({ ok: false, code: "dirty-worktree" });
  expect(tenport.requests()).toEqual([]);
});

test("without Tenport it is no-tenport", async () => {
  await writeGateAtHead();

  const run = await tenbox(["pr", "T-1"], taskWorktree, { TENPORT_URL: "" });

  expect(run.json).toMatchObject({ ok: false, code: "no-tenport" });
});

test("a refusal of Tenport, such as stale checks, is an http error", async () => {
  await writeGateAtHead();
  tenport.answerNext(HTTP_OK);
  tenport.answerNext(HTTP_CONFLICT);

  const run = await tenbox(["pr", "T-1"], taskWorktree);

  expect(run.exitCode).toBe(FAILURE_EXIT);
  expect(run.json).toMatchObject({ ok: false, code: "http" });
  expect(String(run.json.error)).toContain("HTTP 409");
});

test("without an id it is a usage error", async () => {
  const run = await tenbox(["pr"], taskWorktree);

  expect(run.exitCode).toBe(USAGE_EXIT);
  expect(run.json).toMatchObject({ code: "usage" });
});
