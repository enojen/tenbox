import { afterEach, beforeEach, expect, test } from "bun:test";
import path from "node:path";
import { eventLogDir, eventLogFile } from "../../domain/events.ts";
import { files } from "../infra/files.ts";
import { git } from "../infra/git.ts";
import { type FakeClaude, makeFakeClaude, tenbox } from "../test/cli.ts";
import { makeTempProject, type TempProject } from "../test/tempProject.ts";
import { startFakeTenport, TENPORT_TOKEN } from "../test/tenport.ts";

const USAGE_EXIT = 2;
const TENBOX_ROOT = path.resolve(import.meta.dir, "..", "..");
const GATE_ID = "019a0000-0000-7000-8000-00000000ga7e";
const PULL_REQUEST_ID = "019a0000-0000-7000-8000-0000000000pr";

let project: TempProject;
let taskWorktree: string;
let claude: FakeClaude;

beforeEach(async () => {
  project = await makeTempProject({ "tenbox.yaml": "project: demo\n" });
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

const backgroundStarts = async () => {
  const calls = await claude.calls();
  return calls.filter((call) => call.args[0] === "--bg").map((call) => call.args);
};

test("before a gate.passed the step is worker, and a new session starts even when one is listed", async () => {
  const real = await files.realPath(taskWorktree);
  await claude.setSessions([{ id: "bg1", cwd: real, kind: "background", startedAt: 1, pid: 11 }]);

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
      ...["--permission-mode", "acceptEdits", "-n", "tenbox-T-1", "--", "/tenbox:tenbox T-1"],
    ],
  ]);
});

test("after a gate.passed without a later pr.opened the step is pr-worker", async () => {
  await writeGate();

  const next = await run(["next", "T-1"]);

  const starts = await backgroundStarts();
  expect(next.json).toMatchObject({ step: "pr-worker", claude: { state: "started" } });
  expect(starts).toHaveLength(1);
});

test("after a pr.opened from Tenport the step is none and no session starts", async () => {
  await writeGate();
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
