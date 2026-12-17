import { afterEach, beforeEach, expect, test } from "bun:test";
import path from "node:path";
import { files } from "../infra/files.ts";
import { git } from "../infra/git.ts";
import { type FakeClaude, makeFakeClaude, tenbox } from "../test/cli.ts";
import { fakeDocker } from "../test/fakeTools.ts";
import { waitFor } from "../test/helpers.ts";
import { makeTempProject, type TempProject } from "../test/tempProject.ts";
import { foldedTaskOf } from "../test/tenport.ts";

const USAGE_EXIT = 2;
const TENBOX_ROOT = path.resolve(import.meta.dir, "..", "..");

let project: TempProject;
let taskWorktree: string;
let claude: FakeClaude;

beforeEach(async () => {
  project = await makeTempProject({ "tenbox.yaml": 'project: demo\nchecks:\n  unit: "true"\n' });
  await tenbox(["start", "T-1", "--no-claude", "--no-setup"], project.mainDir);
  taskWorktree = path.join(project.wtRoot, "demo", "T-1");
  claude = await makeFakeClaude(project.root);
});

afterEach(async () => {
  await project.remove();
});

const run = (args: string[], env: Record<string, string> = {}) =>
  tenbox(args, taskWorktree, { ...claude.env, ...env });

async function head(): Promise<string> {
  return await git.run(["rev-parse", "HEAD"], taskWorktree);
}

async function addFullCheck(): Promise<void> {
  await files.write(
    path.join(taskWorktree, ".tenbox", "override.yaml"),
    'checks:\n  fast:\n    unit: "true"\n  full:\n    e2e: "true"\n',
  );
}

const backgroundStarts = async () => {
  const calls = await claude.calls();
  return calls.filter((call) => call.args[0] === "--bg").map((call) => call.args);
};

test("before a gate.passed the step is worker and a new background session starts", async () => {
  const next = await run(["next", "T-1"]);

  const starts = await backgroundStarts();
  expect(next.exitCode).toBe(0);
  expect(next.json).toEqual({
    ok: true,
    task: "T-1",
    step: "worker",
    agent: { session: "tenbox-T-1", state: "started" },
  });
  const taskDir = path.join(project.tenboxHome, "k7f3qa", "T-1");
  expect(starts).toEqual([
    [
      ...["--bg", "--model", "sonnet", "--add-dir", taskDir],
      ...["--plugin-dir", TENBOX_ROOT, "--agent", "tenbox:worker"],
      ...["--permission-mode", "auto", "-n", "tenbox-T-1", "--", "/tenbox:tenbox T-1"],
    ],
  ]);
});

test("while a worker session of the task runs, next starts nothing and answers exists", async () => {
  const real = await files.realPath(taskWorktree);
  await claude.setSessions([
    {
      id: "bg1",
      cwd: real,
      kind: "background",
      startedAt: 1,
      pid: 11,
      state: "working",
      status: "busy",
    },
  ]);

  const next = await run(["next", "T-1"]);

  expect(next.json).toEqual({
    ok: true,
    task: "T-1",
    step: "worker",
    agent: { session: "tenbox-T-1", state: "exists" },
  });
  const starts = await backgroundStarts();
  expect(starts).toEqual([]);
});

test("an idle worker session counts as not running, whatever its state, so next starts the step", async () => {
  const real = await files.realPath(taskWorktree);
  await claude.setSessions([
    {
      id: "bg1",
      cwd: real,
      kind: "background",
      startedAt: 1,
      pid: 11,
      state: "working",
      status: "idle",
    },
  ]);

  const next = await run(["next", "T-1"]);

  expect(next.json).toMatchObject({ ok: true, step: "worker", agent: { state: "started" } });
  const starts = await backgroundStarts();
  expect(starts).toHaveLength(1);
});

test("a waiting worker session counts as running", async () => {
  const real = await files.realPath(taskWorktree);
  await claude.setSessions([
    {
      id: "bg1",
      cwd: real,
      kind: "background",
      startedAt: 1,
      pid: 11,
      state: "done",
      status: "waiting",
    },
  ]);

  const next = await run(["next", "T-1"]);

  expect(next.json).toMatchObject({ ok: true, step: "worker", agent: { state: "exists" } });
  const starts = await backgroundStarts();
  expect(starts).toEqual([]);
});

test("a worker session with no status counts as not running", async () => {
  const real = await files.realPath(taskWorktree);
  await claude.setSessions([
    { id: "bg1", cwd: real, kind: "background", startedAt: 1, pid: 11, state: "working" },
  ]);

  const next = await run(["next", "T-1"]);

  expect(next.json).toMatchObject({ ok: true, step: "worker", agent: { state: "started" } });
});

test("while a try agent of the task runs, next starts nothing, not even the project runtime", async () => {
  const sha = await head();
  project.tenport.setFoldedTask(foldedTaskOf({ step: "try", sha, gaps: [] }));
  await files.write(
    path.join(taskWorktree, "compose.yaml"),
    'services:\n  api:\n    build: .\n    ports:\n      - "8080:3000"\n',
  );
  const tryDir = path.join(project.tenboxHome, "try", "k7f3qa-T-1");
  await files.mkdir(tryDir);
  const real = await files.realPath(tryDir);
  await claude.setSessions([
    {
      id: "bg2",
      cwd: real,
      kind: "background",
      startedAt: 1,
      pid: 12,
      state: "working",
      status: "busy",
    },
  ]);
  const calls = fakeDocker();

  const next = await run(["next", "T-1"]);

  expect(next.json).toMatchObject({ ok: true, step: "try", agent: { state: "exists" } });
  const starts = await backgroundStarts();
  expect(starts).toEqual([]);
  expect(calls).toEqual([]);
});

test("the step pr-worker that Tenport answers starts a worker session", async () => {
  const sha = await head();
  project.tenport.setFoldedTask(foldedTaskOf({ step: "pr-worker", sha, gaps: [] }));

  const next = await run(["next", "T-1"]);

  const starts = await backgroundStarts();
  expect(next.json).toMatchObject({ step: "pr-worker", agent: { state: "started" } });
  expect(starts).toHaveLength(1);
});

test("the step check starts the check run of the sha that Tenport answers in the background", async () => {
  await addFullCheck();
  const sha = await head();
  project.tenport.setFoldedTask((stored) =>
    stored.some((event) => event.type === "check.finished")
      ? foldedTaskOf({ step: "pr-worker", sha, gaps: [] })
      : foldedTaskOf({ step: "check", sha, gaps: [] }),
  );

  const next = await run(["next", "T-1"]);

  expect(next.json).toEqual({
    ok: true,
    task: "T-1",
    step: "check",
    agent: { session: "tenbox-T-1", state: "skipped" },
  });
  const finished = await waitFor(async () => {
    const logged = project.tenport.storedEvents;
    return logged.find((event) => event.type === "check.finished");
  });
  expect(finished).toMatchObject({ tier: "full", sha });
  const starts = await waitFor(async () => {
    const found = await backgroundStarts();
    return found.length > 0 ? found : undefined;
  });
  expect(starts).toHaveLength(1);
});

test("the step none starts no session", async () => {
  project.tenport.setFoldedTask(foldedTaskOf({ step: "none", sha: null, gaps: [] }));

  const next = await run(["next", "T-1"]);
  const starts = await backgroundStarts();

  expect(next.json).toEqual({
    ok: true,
    task: "T-1",
    step: "none",
    agent: { session: "tenbox-T-1", state: "skipped" },
  });
  expect(starts).toEqual([]);
});

test("an unknown step fails with unknown-step and starts nothing", async () => {
  project.tenport.setFoldedTask(foldedTaskOf({ step: "merge", sha: null, gaps: [] }));

  const next = await run(["next", "T-1"]);
  const starts = await backgroundStarts();

  expect(next.json).toEqual({
    ok: false,
    code: "unknown-step",
    error: 'this Tenbox does not know the step "merge": update Tenbox',
    details: { step: "merge" },
  });
  expect(starts).toEqual([]);
});

test("without claude in PATH the session is unavailable", async () => {
  const next = await tenbox(["next", "T-1"], taskWorktree);

  expect(next.json).toMatchObject({ step: "worker", agent: { state: "unavailable" } });
});

test("without an id it is a usage error", async () => {
  const next = await run(["next"]);

  expect(next.exitCode).toBe(USAGE_EXIT);
  expect(next.json).toMatchObject({ code: "usage" });
});
