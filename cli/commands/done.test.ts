import { afterEach, beforeEach, expect, test } from "bun:test";
import path from "node:path";
import { files } from "../infra/files.ts";
import { git } from "../infra/git.ts";
import { type FakeClaude, makeFakeClaude, tenbox } from "../test/cli.ts";
import { waitFor } from "../test/helpers.ts";
import { makeTempProject, type TempProject } from "../test/tempProject.ts";
import { foldedTaskOf } from "../test/tenport.ts";

const USAGE_EXIT = 2;
const FAILURE_EXIT = 1;
const HTTP_CONFLICT = 409;

let project: TempProject;
let origin: string;
let taskWorktree: string;
let claude: FakeClaude;

beforeEach(async () => {
  project = await makeTempProject({ "tenbox.yaml": 'project: demo\nchecks:\n  unit: "true"\n' });
  origin = await project.addOrigin();
  await tenbox(["start", "T-1", "--no-claude", "--no-setup"], project.mainDir);
  taskWorktree = path.join(project.wtRoot, "demo", "T-1");
  claude = await makeFakeClaude(project.root);
  await files.write(path.join(taskWorktree, "a.ts"), "export const a = 1;\n");
  await git.run(["add", "a.ts"], taskWorktree);
  await git.run(["commit", "-q", "-m", "a"], taskWorktree);
});

afterEach(async () => {
  await project.remove();
});

const run = (args: string[]) => tenbox(args, taskWorktree, claude.env);

async function head(): Promise<string> {
  return await git.run(["rev-parse", "HEAD"], taskWorktree);
}

async function pushedHead(): Promise<string | null> {
  return await git.findCommit(origin, "refs/heads/feat/T-1");
}

async function addFullCheck(): Promise<void> {
  await files.write(
    path.join(taskWorktree, ".tenbox", "override.yaml"),
    'checks:\n  fast:\n    unit: "true"\n  full:\n    e2e: "true"\n',
  );
}

const isFullCheck = (event: Record<string, unknown>) =>
  event.type === "check.finished" && event.tier === "full";

const fullChecks = () => project.tenport.storedEvents.filter(isFullCheck);

const gateRequests = () =>
  project.tenport.requests().filter((request) => request.path === "/tasks/T-1/gate");

test("it pushes the branch, sends HEAD to the gate of Tenport and starts the check run of its step", async () => {
  await addFullCheck();
  const sha = await head();
  project.tenport.setFoldedTask((stored) =>
    stored.some(isFullCheck)
      ? foldedTaskOf({ step: "pr-worker", sha, gaps: [] })
      : foldedTaskOf({ step: "check", sha, gaps: [] }),
  );

  const done = await run(["done", "T-1"]);

  expect(done.exitCode).toBe(0);
  expect(done.json).toEqual({
    ok: true,
    task: "T-1",
    step: "check",
    agent: { session: "tenbox-T-1", state: "skipped" },
  });
  const pushed = await pushedHead();
  expect(pushed).toBe(sha);
  expect(gateRequests().map((request) => request.body)).toEqual([
    { head: sha, clean: true, full_checks: true },
  ]);
  expect(done.err).not.toContain("warning");
  const settled = await waitFor(async () => fullChecks()[0]);
  expect(settled).toMatchObject({ tier: "full", sha, ok: true });
  const log = path.join(taskWorktree, ".tenbox", `check-run-${sha}.log`);
  const logged = await waitFor(async () => {
    const text = await files.read(log);
    return text?.includes("pr-worker") ? text : undefined;
  });
  expect(logged).toContain('"step": "pr-worker"');
  const calls = await waitFor(async () => {
    const found = await claude.calls();
    return found.some((call) => call.args[0] === "--bg") ? found : undefined;
  });
  expect(calls.at(-1)?.args).toEqual(expect.arrayContaining(["--bg", "--", "/tenbox:tenbox T-1"]));
});

test("on a project without a full check it tells Tenport so and starts the step it answers", async () => {
  const sha = await head();
  project.tenport.setFoldedTask(foldedTaskOf({ step: "pr-worker", sha, gaps: [] }));

  const done = await run(["done", "T-1"]);

  const calls = await claude.calls();
  expect(done.json).toEqual({
    ok: true,
    task: "T-1",
    step: "pr-worker",
    agent: { session: "tenbox-T-1", state: "started" },
  });
  expect(gateRequests().map((request) => request.body)).toEqual([
    { head: sha, clean: true, full_checks: false },
  ]);
  expect(calls.at(-1)?.args).toEqual(expect.arrayContaining(["--bg", "--", "/tenbox:tenbox T-1"]));
  expect(fullChecks()).toEqual([]);
});

test("a dirty worktree is sent as not clean", async () => {
  await files.write(path.join(taskWorktree, "b.ts"), "export const b = 2;\n");
  const sha = await head();
  project.tenport.setFoldedTask(foldedTaskOf({ step: "pr-worker", sha, gaps: [] }));

  await run(["done", "T-1"]);

  expect(gateRequests().map((request) => request.body)).toEqual([
    expect.objectContaining({ clean: false }),
  ]);
});

test("a gate that Tenport refuses is gate-refused with its text and missing list, and starts nothing", async () => {
  const detail = 'the gate refuses T-1: missing proof ("b2"), review';
  project.tenport.answerNext(HTTP_CONFLICT, {
    code: "gate-refused",
    detail,
    missing: ["proof", "review"],
  });

  const done = await run(["done", "T-1"]);

  expect(done.exitCode).toBe(FAILURE_EXIT);
  expect(done.json).toEqual({
    ok: false,
    code: "gate-refused",
    error: detail,
    details: { missing: ["proof", "review"] },
  });
  const calls = await claude.calls();
  expect(calls).toEqual([]);
});

test("the warnings of a passed gate go to stderr", async () => {
  const sha = await head();
  project.tenport.setFoldedTask(foldedTaskOf({ step: "pr-worker", sha, gaps: ["intent", "note"] }));

  const done = await run(["done", "T-1"]);

  expect(done.json).toMatchObject({ ok: true, step: "pr-worker" });
  expect(done.err).toContain("tenbox done: warning: missing intent, note");
});

test("a failed push stops before the gate", async () => {
  await git.run(["remote", "set-url", "origin", path.join(project.root, "gone.git")], taskWorktree);

  const done = await run(["done", "T-1"]);

  expect(done.exitCode).toBe(FAILURE_EXIT);
  expect(done.json).toMatchObject({ ok: false, code: "git" });
  expect(gateRequests()).toEqual([]);
});

test("without an id it is a usage error", async () => {
  const done = await run(["done"]);

  expect(done.exitCode).toBe(USAGE_EXIT);
  expect(done.json).toMatchObject({ code: "usage" });
});

test("it starts no run for a task that runs on the cluster", async () => {
  await addFullCheck();
  const sha = await head();
  project.tenport.setFoldedTask(
    foldedTaskOf({ step: "check", sha, state: { runs_on: "cluster" } }),
  );

  const done = await run(["done", "T-1"]);

  expect(done.exitCode).toBe(0);
  expect(done.json).toMatchObject({ ok: true, task: "T-1", step: "check" });
  expect(done.json).not.toHaveProperty("run");
  const posted = project.tenport.requests().filter((r) => r.path === "/runs");
  expect(posted).toEqual([]);
  expect(fullChecks()).toEqual([]);
});
