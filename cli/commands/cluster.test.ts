import { afterEach, expect, test } from "bun:test";
import path from "node:path";
import { tenbox } from "../test/cli.ts";
import { exists } from "../test/helpers.ts";
import { makeTempProject, type TempProject } from "../test/tempProject.ts";
import {
  type FakeTenport,
  type FoldedTaskChange,
  foldedTaskOf,
  RUN_NAME,
  TASK_TITLE,
  TENPORT_TOKEN,
} from "../test/tenport.ts";

const FULL_MANIFEST =
  'project: demo\nchecks:\n  fast:\n    unit: "true"\n  full:\n    e2e: "true"\n';
const AUTHOR = { name: "tenbox-test", email: "tenbox-test@example.com" };
const WORKER_AGENT_RUN = {
  project: "k7f3qa",
  task: "T-1",
  kind: "worker-agent",
  command: ["tenbox", "start", "T-1"],
  base: "main",
  class: "build",
  author: AUTHOR,
};
const HTTP_OK = 200;
const HTTP_CONFLICT = 409;
const SHA = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

let project: TempProject;
let tenport: FakeTenport;
async function setup(manifest: string): Promise<void> {
  project = await makeTempProject({ "tenbox.yaml": manifest });
  tenport = project.tenport;
}

afterEach(async () => {
  await project.remove();
});

const run = (args: string[]) => tenbox(args, project.mainDir);
const runPosts = () => tenport.requests().filter((r) => r.method === "POST" && r.path === "/runs");

function onCluster(change: FoldedTaskChange = {}): void {
  tenport.setFoldedTask(
    foldedTaskOf({ ...change, state: { runs_on: "cluster", ...change.state } }),
  );
}

async function startOnCluster(): Promise<void> {
  const started = await run(["start", "T-1", "--cluster"]);
  expect(started.exitCode).toBe(0);
  tenport.requests().length = 0;
}

test("start --cluster writes task.started with runs_on, posts one worker agent run and makes no worktree", async () => {
  await setup(FULL_MANIFEST);
  const started = await run(["start", "T-1", "--cluster"]);

  expect(started.exitCode).toBe(0);
  expect(started.json).toEqual({
    ok: true,
    task: "T-1",
    project: "demo",
    branch: "feat/T-1",
    base: "main",
    run: RUN_NAME,
  });
  const worktreeExists = await exists(path.join(project.wtRoot, "demo", "T-1"));
  expect(worktreeExists).toBe(false);
  expect(tenport.events()).toMatchObject([
    { type: "task.started", runs_on: "cluster", branch: "feat/T-1" },
  ]);
  expect(runPosts().map((r) => r.body)).toEqual([WORKER_AGENT_RUN]);
});

test("start --cluster writes task.started with the title and url of the task", async () => {
  await setup(FULL_MANIFEST);
  const started = await run(["start", "T-1", "--cluster"]);

  expect(started.exitCode).toBe(0);
  expect(tenport.events()).toMatchObject([
    { type: "task.started", title: TASK_TITLE, url: "https://github.com/enojen/demo/issues/T-1" },
  ]);
});

test("start --cluster of a waiting task is refused with task-waiting and reads no lane", async () => {
  await setup(FULL_MANIFEST);
  onCluster({ waits_for: { project: "m2n8xb", project_name: "demo", task: "T-0" } });
  const started = await run(["start", "T-1", "--cluster"]);
  const paths = tenport.requests().map((request) => request.path);

  expect(started.exitCode).toBe(1);
  expect(started.json).toMatchObject({ ok: false, code: "task-waiting" });
  expect(paths.filter((one) => one.startsWith("/lanes") || one === "/me")).toEqual([]);
  expect(runPosts()).toHaveLength(0);
  expect(tenport.events()).toEqual([]);
});

test("start --cluster of a started task is refused with task-in-progress and names tenbox next", async () => {
  await setup(FULL_MANIFEST);
  tenport.answerNext(HTTP_OK);
  tenport.answerNext(HTTP_OK);
  tenport.answerNext(HTTP_CONFLICT, { code: "task-in-progress", detail: "T-1 is in progress" });
  const started = await run(["start", "T-1", "--cluster"]);

  expect(started.exitCode).toBe(1);
  expect(started.json).toMatchObject({ ok: false, code: "task-in-progress" });
  expect(String(started.json.error)).toContain("run: tenbox next T-1");
  expect(runPosts()).toEqual([]);
});

test("start without --cluster writes task.started without runs_on", async () => {
  await setup(FULL_MANIFEST);
  const started = await run(["start", "T-1", "--no-claude", "--no-setup"]);

  expect(started.exitCode).toBe(0);
  const logged = tenport.storedEvents;
  expect(logged[0]).not.toHaveProperty("runs_on");
  expect(runPosts()).toEqual([]);
});

test("next on a cluster task posts to the next endpoint of Tenport with the project and prints its answer", async () => {
  await setup(FULL_MANIFEST);
  await startOnCluster();
  onCluster({ step: "check", sha: SHA });
  tenport.nextStep.step = "check";
  tenport.nextStep.run = RUN_NAME;

  const next = await run(["next", "T-1"]);

  expect(next.exitCode).toBe(0);
  expect(next.json).toEqual({ ok: true, task: "T-1", step: "check", run: RUN_NAME });
  const posted = tenport.requests().filter((r) => r.path === "/tasks/T-1/next");
  expect(posted.map((r) => `${r.method} ${r.query}`)).toEqual(["POST ?project=k7f3qa"]);
  expect(runPosts()).toEqual([]);
});

test("next on a cluster task prints null step and run when Tenport starts nothing", async () => {
  await setup(FULL_MANIFEST);
  await startOnCluster();
  onCluster({ step: "none" });

  const next = await run(["next", "T-1"]);

  expect(next.json).toEqual({ ok: true, task: "T-1", step: null, run: null });
  expect(runPosts()).toEqual([]);
});

test("next on a cluster task fails with the error of Tenport when a Job of the task still runs", async () => {
  await setup(FULL_MANIFEST);
  await startOnCluster();
  onCluster({ step: "worker" });
  tenport.busyTasks.push("T-1");

  const next = await run(["next", "T-1"]);

  expect(next.json).toMatchObject({ ok: false });
  expect(runPosts()).toEqual([]);
});

test("next for a task with no worktree and no runs_on is no-worktree", async () => {
  await setup(FULL_MANIFEST);
  const next = await run(["next", "T-1"]);

  expect(next.json).toMatchObject({ ok: false, code: "no-worktree" });
});

test("the fake Tenport refuses a check run without sha", async () => {
  await setup(FULL_MANIFEST);
  const response = await fetch(`${tenport.url}/runs`, {
    method: "POST",
    headers: { authorization: `Bearer ${TENPORT_TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify({ project: "k7f3qa", task: "T-1", kind: "check-run" }),
  });
  expect(response.status).toBe(400);
  const body = await response.text();
  expect(body).toContain("missing field `sha`");
});

const CARD = "019a0000-0000-7000-8000-00000000ca7d";

test("answer of a cluster task at the step check starts no run", async () => {
  await setup(FULL_MANIFEST);
  await startOnCluster();
  onCluster({ step: "check", sha: SHA, card: { card: CARD, question: "Which one?", options: [] } });

  const answer = await run(["answer", "T-1", "--text", "b"]);

  expect(answer.exitCode).toBe(0);
  expect(answer.json).toEqual({
    ok: true,
    task: "T-1",
    card: CARD,
    agent: { session: "tenbox-T-1", state: "skipped" },
  });
  expect(tenport.events()).toMatchObject([{ type: "card.answered", card: CARD, answer: "b" }]);
  expect(tenport.events()[0]).not.toHaveProperty("head");
  expect(runPosts()).toEqual([]);
});

test("answer of a cluster task with no open card is no-card and posts no run", async () => {
  await setup(FULL_MANIFEST);
  await startOnCluster();
  onCluster();

  const answer = await run(["answer", "T-1", "--text", "b"]);

  expect(answer.json).toMatchObject({ ok: false, code: "no-card" });
  expect(runPosts()).toEqual([]);
});
