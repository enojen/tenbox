import { afterEach, expect, test } from "bun:test";
import path from "node:path";
import { eventLogDir, eventLogFile } from "../../domain/events.ts";
import { files } from "../infra/files.ts";
import { tenbox } from "../test/cli.ts";
import { exists, readEventLog } from "../test/helpers.ts";
import { makeTempProject, type TempProject } from "../test/tempProject.ts";
import { type FakeTenport, RUN_NAME, startFakeTenport, TENPORT_TOKEN } from "../test/tenport.ts";

const FULL_MANIFEST =
  'project: demo\nchecks:\n  fast:\n    unit: "true"\n  full:\n    e2e: "true"\n';
const FAST_MANIFEST = 'project: demo\nchecks:\n  unit: "true"\n';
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
const SHA = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

let project: TempProject;
let tenport: FakeTenport;
let env: Record<string, string>;
let eventNumber = 0;

async function setup(manifest: string): Promise<void> {
  project = await makeTempProject({ "tenbox.yaml": manifest });
  tenport = startFakeTenport();
  env = { TENPORT_URL: tenport.url, TENPORT_TOKEN };
  eventNumber = 0;
}

afterEach(async () => {
  tenport.stop();
  await project.remove();
});

const taskDir = () => path.join(project.tenboxHome, "k7f3qa", "T-1");
const run = (args: string[]) => tenbox(args, project.mainDir, env);
const runPosts = () => tenport.requests().filter((r) => r.method === "POST" && r.path === "/runs");

async function writeEvent(event: Record<string, unknown>): Promise<void> {
  eventNumber += 1;
  const id = `019a0000-0000-7000-8000-${String(eventNumber).padStart(12, "0")}`;
  const at = new Date().toISOString();
  const body = { id, at, project: "k7f3qa", task: "T-1", ...event };
  await files.writeJson(eventLogFile(eventLogDir(taskDir()), id), body);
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
  const logged = await readEventLog(taskDir());
  expect(logged).toMatchObject([{ type: "task.started", runs_on: "cluster", branch: "feat/T-1" }]);
  expect(tenport.events()).toMatchObject([{ type: "task.started", runs_on: "cluster" }]);
  expect(runPosts().map((r) => r.body)).toEqual([WORKER_AGENT_RUN]);
});

test("start without --cluster writes task.started without runs_on", async () => {
  await setup(FULL_MANIFEST);
  const started = await run(["start", "T-1", "--no-claude", "--no-setup"]);

  expect(started.exitCode).toBe(0);
  const logged = await readEventLog(path.join(project.wtRoot, "demo", "T-1", ".tenbox"));
  expect(logged[0]).not.toHaveProperty("runs_on");
  expect(runPosts()).toEqual([]);
});

test("next on a cluster task with no gate posts a worker agent run", async () => {
  await setup(FULL_MANIFEST);
  await startOnCluster();

  const next = await run(["next", "T-1"]);

  expect(next.json).toEqual({
    ok: true,
    task: "T-1",
    step: "worker",
    agent: { session: "tenbox-T-1", state: "skipped" },
    run: RUN_NAME,
  });
  expect(runPosts().map((r) => r.body)).toEqual([WORKER_AGENT_RUN]);
});

test("next reads the events of Tenport when the event log has none of them", async () => {
  await setup(FULL_MANIFEST);
  await startOnCluster();
  tenport.storedEvents.push({
    type: "gate.passed",
    id: "019a0000-0000-7000-8000-0000000000aa",
    at: new Date().toISOString(),
    project: "k7f3qa",
    task: "T-1",
    sha: SHA,
  });

  const next = await run(["next", "T-1"]);

  expect(next.json).toMatchObject({ step: "check", run: RUN_NAME });
});

test("next posts a check run with the sha of the gate and build_image false without scenarios", async () => {
  await setup(FULL_MANIFEST);
  await startOnCluster();
  await writeEvent({ type: "gate.passed", sha: SHA });

  const next = await run(["next", "T-1"]);

  expect(next.json).toMatchObject({ step: "check", run: RUN_NAME });
  expect(runPosts().map((r) => r.body)).toEqual([
    {
      project: "k7f3qa",
      task: "T-1",
      kind: "check-run",
      sha: SHA,
      build_image: false,
      author: AUTHOR,
    },
  ]);
});

test("next posts a check run with build_image true when the last try.written has scenarios", async () => {
  await setup(FULL_MANIFEST);
  await startOnCluster();
  await writeEvent({ type: "try.written", scenarios: ["GET / answers 200"] });
  await writeEvent({ type: "gate.passed", sha: SHA });

  await run(["next", "T-1"]);

  expect(runPosts().map((r) => r.body)).toEqual([
    {
      project: "k7f3qa",
      task: "T-1",
      kind: "check-run",
      sha: SHA,
      build_image: true,
      author: AUTHOR,
    },
  ]);
});

test("next with no full check posts a worker agent run for the step pr-worker", async () => {
  await setup(FAST_MANIFEST);
  await startOnCluster();
  await writeEvent({ type: "gate.passed", sha: SHA });

  const next = await run(["next", "T-1"]);

  expect(next.json).toMatchObject({ step: "pr-worker", run: RUN_NAME });
  expect(runPosts().map((r) => r.body)).toEqual([WORKER_AGENT_RUN]);
});

test("next at the step try posts no run and writes a note that the task waits", async () => {
  await setup(FULL_MANIFEST);
  await startOnCluster();
  await writeEvent({ type: "try.written", scenarios: ["GET / answers 200"] });
  await writeEvent({ type: "gate.passed", sha: SHA });
  await writeEvent({ type: "check.finished", tier: "full", sha: SHA, ok: true, summary: "green" });

  const next = await run(["next", "T-1"]);

  expect(next.json).toMatchObject({ ok: true, step: "try", agent: { state: "skipped" } });
  expect(next.json).not.toHaveProperty("run");
  expect(runPosts()).toEqual([]);
  const logged = await readEventLog(taskDir());
  expect(logged.at(-1)).toMatchObject({ type: "note.added" });
});

test("next at the step none posts no run", async () => {
  await setup(FULL_MANIFEST);
  await startOnCluster();
  await writeEvent({ type: "gate.passed", sha: SHA });
  await writeEvent({ type: "check.finished", tier: "full", sha: SHA, ok: true, summary: "green" });
  await writeEvent({ type: "pr.opened", number: 1, url: "https://github.com/o/r/pull/1" });

  const next = await run(["next", "T-1"]);

  expect(next.json).toMatchObject({ step: "none" });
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

async function openCard(): Promise<void> {
  await writeEvent({ id: CARD, type: "card.opened", question: "Which one?", options: [] });
}

test("answer of a cluster task with no worktree writes card.answered and posts one worker agent run", async () => {
  await setup(FULL_MANIFEST);
  await startOnCluster();
  await openCard();

  const answer = await run(["answer", "T-1", "--text", "b"]);

  expect(answer.exitCode).toBe(0);
  expect(answer.json).toEqual({
    ok: true,
    task: "T-1",
    card: CARD,
    agent: { session: "tenbox-T-1", state: "skipped" },
    run: RUN_NAME,
  });
  const logged = await readEventLog(taskDir());
  expect(logged.find((event) => event?.type === "card.answered")).toMatchObject({
    card: CARD,
    answer: "b",
  });
  expect(tenport.events()).toMatchObject([{ type: "card.answered", card: CARD, answer: "b" }]);
  expect(runPosts().map((r) => r.body)).toEqual([WORKER_AGENT_RUN]);
});

test("answer of a cluster task posts no run when a worker agent run is open", async () => {
  await setup(FULL_MANIFEST);
  await startOnCluster();
  await openCard();
  tenport.busyTasks.push("T-1");

  const answer = await run(["answer", "T-1", "--text", "b"]);

  expect(answer.exitCode).toBe(0);
  expect(answer.json).toEqual({
    ok: true,
    task: "T-1",
    card: CARD,
    agent: { session: "tenbox-T-1", state: "exists" },
  });
  const logged = await readEventLog(taskDir());
  expect(logged.some((event) => event?.type === "card.answered")).toBe(true);
});

test("answer of a cluster task with no open card is no-card and posts no run", async () => {
  await setup(FULL_MANIFEST);
  await startOnCluster();

  const answer = await run(["answer", "T-1", "--text", "b"]);

  expect(answer.json).toMatchObject({ ok: false, code: "no-card" });
  expect(runPosts()).toEqual([]);
});
