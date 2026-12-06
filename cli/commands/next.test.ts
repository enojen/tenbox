import { afterEach, beforeEach, expect, test } from "bun:test";
import path from "node:path";
import { eventLogDir, eventLogFile } from "../../domain/events.ts";
import { files } from "../infra/files.ts";
import { git } from "../infra/git.ts";
import { type FakeClaude, makeFakeClaude, tenbox } from "../test/cli.ts";
import { fakeDocker } from "../test/fakeTools.ts";
import { readEventLog, waitFor } from "../test/helpers.ts";
import { makeTempProject, type TempProject } from "../test/tempProject.ts";
import { startFakeTenport, TENPORT_TOKEN } from "../test/tenport.ts";

const USAGE_EXIT = 2;
const TENBOX_ROOT = path.resolve(import.meta.dir, "..", "..");
const GATE_ID = "019a0000-0000-7000-8000-00000000ga7e";
const FULL_CHECK_ID = "019a0000-0000-7000-8000-0000000fc4ec";
const TRY_WRITTEN_ID = "019a0000-0000-7000-8000-0000000000w1";
const PULL_REQUEST_ID = "019a0000-0000-7000-8000-0000000000pr";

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

async function writeEvent(id: string, event: Record<string, unknown>): Promise<void> {
  const eventLog = eventLogDir(path.join(taskWorktree, ".tenbox"));
  const at = new Date().toISOString();
  await files.writeJson(eventLogFile(eventLog, id), {
    id,
    at,
    project: "k7f3qa",
    task: "T-1",
    ...event,
  });
}

async function writeGate(): Promise<void> {
  const sha = await git.run(["rev-parse", "HEAD"], taskWorktree);
  await writeEvent(GATE_ID, { type: "gate.passed", sha });
}

async function addFullCheck(): Promise<void> {
  await files.write(
    path.join(taskWorktree, ".tenbox", "override.yaml"),
    'checks:\n  fast:\n    unit: "true"\n  full:\n    e2e: "true"\n',
  );
}

async function writeFullCheck(): Promise<void> {
  const sha = await git.run(["rev-parse", "HEAD"], taskWorktree);
  const finished = { type: "check.finished", tier: "full", sha, ok: true, summary: "green" };
  await writeEvent(FULL_CHECK_ID, finished);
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
    claude: { session: "tenbox-T-1", state: "started" },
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
    claude: { session: "tenbox-T-1", state: "exists" },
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

  expect(next.json).toMatchObject({ ok: true, step: "worker", claude: { state: "started" } });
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

  expect(next.json).toMatchObject({ ok: true, step: "worker", claude: { state: "exists" } });
  const starts = await backgroundStarts();
  expect(starts).toEqual([]);
});

test("a worker session with no status counts as not running", async () => {
  const real = await files.realPath(taskWorktree);
  await claude.setSessions([
    { id: "bg1", cwd: real, kind: "background", startedAt: 1, pid: 11, state: "working" },
  ]);

  const next = await run(["next", "T-1"]);

  expect(next.json).toMatchObject({ ok: true, step: "worker", claude: { state: "started" } });
});

test("while a try agent of the task runs, next starts nothing, not even the project runtime", async () => {
  await addFullCheck();
  await writeGate();
  await writeFullCheck();
  await writeEvent(TRY_WRITTEN_ID, { type: "try.written", scenarios: ["s"] });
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

  expect(next.json).toMatchObject({ ok: true, step: "try", claude: { state: "exists" } });
  const starts = await backgroundStarts();
  expect(starts).toEqual([]);
  expect(calls).toEqual([]);
});

test("after a gate.passed on a project without a full check the step is pr-worker", async () => {
  await writeGate();

  const next = await run(["next", "T-1"]);

  const starts = await backgroundStarts();
  expect(next.json).toMatchObject({ step: "pr-worker", claude: { state: "started" } });
  expect(starts).toHaveLength(1);
});

test("after a gate.passed with no full check for its sha the step is check, and the check run starts in the background", async () => {
  await addFullCheck();
  await writeGate();
  const sha = await git.run(["rev-parse", "HEAD"], taskWorktree);

  const next = await run(["next", "T-1"]);

  expect(next.json).toEqual({
    ok: true,
    task: "T-1",
    step: "check",
    claude: { session: "tenbox-T-1", state: "skipped" },
  });
  const finished = await waitFor(async () => {
    const logged = await readEventLog(path.join(taskWorktree, ".tenbox"));
    return logged.find((event) => event?.type === "check.finished");
  });
  expect(finished).toMatchObject({ tier: "full", sha });
  const starts = await waitFor(async () => {
    const found = await backgroundStarts();
    return found.length > 0 ? found : undefined;
  });
  expect(starts).toHaveLength(1);
});

test("after a gate.passed and a green full check without a later pr.opened the step is pr-worker", async () => {
  await addFullCheck();
  await writeGate();
  await writeFullCheck();

  const next = await run(["next", "T-1"]);

  const starts = await backgroundStarts();
  expect(next.json).toMatchObject({ step: "pr-worker", claude: { state: "started" } });
  expect(starts).toHaveLength(1);
});

test("after a pr.opened from Tenport the step is none and no session starts", async () => {
  await writeGate();
  await writeFullCheck();
  const tenport = startFakeTenport();
  tenport.storedEvents.push({
    id: PULL_REQUEST_ID,
    at: new Date(Date.now() + 1000).toISOString(),
    type: "pr.opened",
    project: "k7f3qa",
    task: "T-1",
    number: 12,
  });

  const next = await run(["next", "T-1"], { TENPORT_URL: tenport.url, TENPORT_TOKEN });
  tenport.stop();
  const starts = await backgroundStarts();

  expect(next.json).toEqual({
    ok: true,
    task: "T-1",
    step: "none",
    claude: { session: "tenbox-T-1", state: "skipped" },
  });
  expect(starts).toEqual([]);
});

test("a gate.passed after the pr.opened is pr-worker again", async () => {
  await writeEvent(PULL_REQUEST_ID, { type: "pr.opened", number: 12 });
  await writeGate();
  await writeFullCheck();

  const next = await run(["next", "T-1"]);

  expect(next.json).toMatchObject({ step: "pr-worker" });
});

test("without claude in PATH the session is unavailable", async () => {
  const next = await tenbox(["next", "T-1"], taskWorktree);

  expect(next.json).toMatchObject({ step: "worker", claude: { state: "unavailable" } });
});

test("without an id it is a usage error", async () => {
  const next = await run(["next"]);

  expect(next.exitCode).toBe(USAGE_EXIT);
  expect(next.json).toMatchObject({ code: "usage" });
});
