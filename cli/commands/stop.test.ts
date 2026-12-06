import { afterEach, beforeEach, expect, test } from "bun:test";
import path from "node:path";
import { eventLogDir, eventLogFile } from "../../domain/events.ts";
import { files } from "../infra/files.ts";
import { git } from "../infra/git.ts";
import { type FakeClaude, makeFakeClaude, tenbox } from "../test/cli.ts";
import { fakeDocker } from "../test/fakeTools.ts";
import { captureStderr } from "../test/helpers.ts";
import { makeTempProject, type TempProject } from "../test/tempProject.ts";
import { runStopHook } from "./stop.ts";

const WORKER_SESSION = "11111111-aaaa-4aaa-8aaa-111111111111";
const OTHER_SESSION = "22222222-bbbb-4bbb-8bbb-222222222222";
const BEFORE = "2026-12-06T10:00:00.000Z";
const AFTER = "2026-12-06T10:01:00.000Z";
const LATER = "2026-12-06T10:02:00.000Z";
const TRY_WRITTEN = "2026-12-06T10:01:30.000Z";

let project: TempProject;
let taskWorktree: string;
let claude: FakeClaude;
let savedPath: string | undefined;

beforeEach(async () => {
  project = await makeTempProject({ "tenbox.yaml": 'project: demo\nchecks:\n  unit: "true"\n' });
  await tenbox(["start", "T-1", "--no-claude", "--no-setup"], project.mainDir);
  taskWorktree = path.join(project.wtRoot, "demo", "T-1");
  claude = await makeFakeClaude(project.root);
  savedPath = process.env.PATH;
  process.env.PATH = claude.env.PATH ?? "";
});

afterEach(async () => {
  process.env.PATH = savedPath ?? "";
  await project.remove();
});

let eventNumber = 0;

async function writeEvent(at: string, event: Record<string, unknown>): Promise<void> {
  eventNumber += 1;
  const id = `019a0000-0000-7000-8000-${String(eventNumber).padStart(12, "0")}`;
  const eventLog = eventLogDir(path.join(taskWorktree, ".tenbox"));
  await files.writeJson(eventLogFile(eventLog, id), {
    id,
    at,
    project: "k7f3qa",
    task: "T-1",
    ...event,
  });
}

const sessionStarted = (at: string, session = WORKER_SESSION) =>
  writeEvent(at, { type: "session.started", session, source: "startup" });

async function writeGate(at: string): Promise<string> {
  const sha = await git.run(["rev-parse", "HEAD"], taskWorktree);
  await writeEvent(at, { type: "gate.passed", sha });
  return sha;
}

async function writeFullCheck(at: string, sha: string): Promise<void> {
  await writeEvent(at, { type: "check.finished", tier: "full", sha, ok: true, summary: "green" });
}

async function addFullCheck(): Promise<void> {
  await files.write(
    path.join(taskWorktree, ".tenbox", "override.yaml"),
    'checks:\n  fast:\n    unit: "true"\n  full:\n    e2e: "true"\n',
  );
}

async function writeTryScenarios(): Promise<void> {
  await writeEvent(TRY_WRITTEN, { type: "try.written", scenarios: ["s"] });
}

async function commitCompose(): Promise<void> {
  await files.write(
    path.join(taskWorktree, "compose.yaml"),
    'services:\n  api:\n    build: .\n    ports:\n      - "8080:3000"\n',
  );
  await git.run(["add", "-A"], taskWorktree);
  await git.run(["commit", "-m", "compose"], taskWorktree);
}

async function setBusyWorker(session: string): Promise<void> {
  const real = await files.realPath(taskWorktree);
  await claude.setSessions([
    {
      id: session.slice(0, 8),
      sessionId: session,
      cwd: real,
      kind: "background",
      startedAt: 1,
      pid: 11,
      state: "working",
      status: "busy",
    },
  ]);
}

const stopInput = (fields: Record<string, unknown> = {}) =>
  JSON.stringify({
    session_id: WORKER_SESSION,
    cwd: taskWorktree,
    hook_event_name: "Stop",
    background_tasks: [],
    ...fields,
  });

const backgroundStarts = async () => {
  const calls = await claude.calls();
  return calls.filter((call) => call.args[0] === "--bg").map((call) => call.args);
};

async function setupGatedWorker(): Promise<void> {
  await addFullCheck();
  await commitCompose();
  await sessionStarted(BEFORE);
  const sha = await writeGate(AFTER);
  await writeTryScenarios();
  await writeFullCheck(LATER, sha);
  await setBusyWorker(WORKER_SESSION);
  fakeDocker();
}

test("a Stop of the worker that passed the gate starts the try step although that worker is still busy", async () => {
  await setupGatedWorker();

  const output = await runStopHook(stopInput());

  const starts = await backgroundStarts();
  expect(output).toEqual({});
  expect(starts).toHaveLength(1);
  expect(starts[0]).toContain("tenbox:try");
});

test("a Stop of the worker that passed the gate still finds another running session", async () => {
  await setupGatedWorker();
  const real = await files.realPath(taskWorktree);
  await claude.setSessions([
    {
      id: "11111111",
      sessionId: WORKER_SESSION,
      cwd: real,
      kind: "background",
      startedAt: 1,
      pid: 11,
      status: "busy",
    },
    {
      id: "22222222",
      sessionId: OTHER_SESSION,
      cwd: real,
      kind: "background",
      startedAt: 2,
      pid: 12,
      status: "busy",
    },
  ]);

  await runStopHook(stopInput());

  const starts = await backgroundStarts();
  expect(starts).toEqual([]);
});

test("a Stop with a background task in flight starts nothing", async () => {
  await setupGatedWorker();

  await runStopHook(
    stopInput({ background_tasks: [{ id: "t1", type: "subagent", status: "running" }] }),
  );

  const starts = await backgroundStarts();
  expect(starts).toEqual([]);
});

test("a Stop of a worker with no gate.passed after its session.started starts nothing", async () => {
  await addFullCheck();
  const sha = await writeGate(BEFORE);
  await sessionStarted(AFTER);
  await writeFullCheck(LATER, sha);
  await setBusyWorker(WORKER_SESSION);

  await runStopHook(stopInput());

  const starts = await backgroundStarts();
  expect(starts).toEqual([]);
});

test("a Stop of a worker that never passed a gate starts nothing", async () => {
  await sessionStarted(BEFORE);
  await setBusyWorker(WORKER_SESSION);

  await runStopHook(stopInput());

  const starts = await backgroundStarts();
  expect(starts).toEqual([]);
});

test("a Stop while the step is check starts nothing, not even the check run", async () => {
  await addFullCheck();
  await sessionStarted(BEFORE);
  await writeGate(AFTER);
  await setBusyWorker(WORKER_SESSION);

  await runStopHook(stopInput());

  const taskFiles = await files.list(path.join(taskWorktree, ".tenbox"));
  const starts = await backgroundStarts();
  expect(starts).toEqual([]);
  expect(taskFiles.filter((name) => name.startsWith("check-run-"))).toEqual([]);
});

test("a Stop outside a task worktree starts nothing", async () => {
  await setupGatedWorker();
  const tryDir = path.join(project.tenboxHome, "try", "k7f3qa-T-1");
  await files.mkdir(tryDir);

  const stopped = await captureStderr(async () => {
    await runStopHook(stopInput({ cwd: tryDir }));
    await runStopHook(stopInput({ cwd: project.mainDir }));
  });

  const starts = await backgroundStarts();
  expect(starts).toEqual([]);
  expect(stopped.stderr).toBe("");
});

test("a Stop with an input that is not a hook input prints {} and starts nothing", async () => {
  await setupGatedWorker();

  const output = await runStopHook("not json");

  expect(output).toEqual({});
  const starts = await backgroundStarts();
  expect(starts).toEqual([]);
});
