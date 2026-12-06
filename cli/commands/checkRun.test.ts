import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { files } from "../infra/files.ts";
import { git } from "../infra/git.ts";
import { type FakeClaude, makeFakeClaude, tenbox } from "../test/cli.ts";
import { fakeDocker } from "../test/fakeTools.ts";
import { readEventLog, writeTaskEvent } from "../test/helpers.ts";
import { makeTempProject, type TempProject } from "../test/tempProject.ts";

const GATE_ID = "019a0000-0000-7000-8000-00000000ga7e";
const CLONE_PREFIX = "tenbox-check-run-";

let project: TempProject;
let taskWorktree: string;
let claude: FakeClaude;
let sha: string;

async function setup(manifest: Record<string, unknown>): Promise<void> {
  project = await makeTempProject({
    "tenbox.yaml": JSON.stringify({ project: "demo", id: "k7f3qa", ...manifest }),
    "compose.yaml": 'services:\n  api:\n    build: .\n    ports:\n      - "8080:3000"\n',
  });
  await tenbox(["start", "T-1", "--no-claude", "--no-setup"], project.mainDir);
  taskWorktree = path.join(project.wtRoot, "demo", "T-1");
  claude = await makeFakeClaude(project.root);
  await files.write(path.join(taskWorktree, "tracked.txt"), "tracked\n");
  await git.run(["add", "-A"], taskWorktree);
  await git.run(["commit", "-m", "work"], taskWorktree);
  sha = await git.run(["rev-parse", "HEAD"], taskWorktree);
  await files.write(path.join(taskWorktree, "untracked.txt"), "untracked\n");
  await writeTaskEvent(taskWorktree, { id: GATE_ID, type: "gate.passed", sha });
}

const checkRun = () => tenbox(["check-run", "T-1", "--sha", sha], taskWorktree, claude.env);

const finishedChecks = async () => {
  const logged = await readEventLog(path.join(taskWorktree, ".tenbox"));
  return logged.filter((event) => event?.type === "check.finished");
};

const cloneDirs = async () => {
  const names = await readdir(os.tmpdir());
  return names.filter((name) => name.startsWith(CLONE_PREFIX));
};

beforeEach(async () => {
  const leftover = await cloneDirs();
  expect(leftover).toEqual([]);
});

afterEach(async () => {
  await project.remove();
});

describe("tenbox check-run", () => {
  test("a green full tier on the clean clone writes a full check.finished and starts the PR worker", async () => {
    await setup({
      setup: "echo ran > setup.txt",
      checks: {
        full: { clean: "test -f tracked.txt && test -f setup.txt && test ! -e untracked.txt" },
      },
    });

    const run = await checkRun();

    expect(run.json).toMatchObject({ ok: true, step: "pr-worker", claude: { state: "started" } });
    const finished = await finishedChecks();
    expect(finished).toMatchObject([
      { tier: "full", sha, ok: true, summary: "all 1 check(s) pass" },
    ]);
    const leftover = await cloneDirs();
    expect(leftover).toEqual([]);
    const calls = await claude.calls();
    expect(calls.filter((call) => call.args[0] === "--bg")).toHaveLength(1);
  });

  test("a red full check writes a red check.finished and starts the worker", async () => {
    await setup({ checks: { full: { e2e: "exit 3" } } });

    const run = await checkRun();

    expect(run.json).toMatchObject({ ok: true, step: "worker", claude: { state: "started" } });
    const finished = await finishedChecks();
    expect(finished).toMatchObject([
      { tier: "full", sha, ok: false, summary: expect.stringContaining("e2e: failed with exit 3") },
    ]);
    const leftover = await cloneDirs();
    expect(leftover).toEqual([]);
  });

  test("a failed setup writes a red check.finished with the reason and removes the clone", async () => {
    await setup({ setup: "echo no-way >&2; exit 4", checks: { full: { unit: "true" } } });

    const run = await checkRun();

    expect(run.json).toMatchObject({ ok: true, step: "worker" });
    const finished = await finishedChecks();
    expect(finished).toMatchObject([
      { tier: "full", sha, ok: false, summary: expect.stringContaining("no-way") },
    ]);
    const leftover = await cloneDirs();
    expect(leftover).toEqual([]);
  });

  test("a sha that is not in the repository writes a red check.finished", async () => {
    await setup({ checks: { full: { unit: "true" } } });
    sha = "0000000000000000000000000000000000000001";
    await writeTaskEvent(taskWorktree, { id: `${GATE_ID}x`, type: "gate.passed", sha });

    const run = await checkRun();

    expect(run.json).toMatchObject({ ok: true, step: "worker" });
    const finished = await finishedChecks();
    expect(finished).toMatchObject([{ tier: "full", sha, ok: false }]);
    const leftover = await cloneDirs();
    expect(leftover).toEqual([]);
  });

  describe("the Try image", () => {
    const writeScenarios = () =>
      writeTaskEvent(taskWorktree, { id: "019a-try-1", type: "try.written", scenarios: ["s"] });

    test("a green full tier with scenarios builds the image project:sha in the clean clone", async () => {
      await setup({ checks: { full: { unit: "true" } } });
      await writeScenarios();
      const calls = fakeDocker();

      const run = await checkRun();

      expect(run.json).toMatchObject({ ok: true, step: "try" });
      expect(calls[0]).toEqual(["build", "-t", `demo:${sha}`, "."]);
      expect(calls[1]?.slice(0, 2)).toEqual(["compose", "-p"]);
      const finished = await finishedChecks();
      expect(finished).toMatchObject([{ tier: "full", sha, ok: true }]);
    });

    test("without scenarios or after a no Try record no image is built", async () => {
      await setup({ checks: { full: { unit: "true" } } });
      await writeTaskEvent(taskWorktree, {
        id: "019a-try-1",
        type: "try.written",
        none: true,
        reason: "r",
      });
      const calls = fakeDocker();

      const run = await checkRun();

      expect(run.json).toMatchObject({ ok: true, step: "pr-worker" });
      expect(calls).toEqual([]);
    });

    test("a red full tier builds no image", async () => {
      await setup({ checks: { full: { e2e: "exit 3" } } });
      await writeScenarios();
      const calls = fakeDocker();

      await checkRun();

      expect(calls).toEqual([]);
    });

    test("a failed build makes the full check red with the reason in the summary", async () => {
      await setup({ checks: { full: { unit: "true" } } });
      await writeScenarios();
      fakeDocker(() => ({ exitCode: 1, stderr: "no such Dockerfile" }));

      const run = await checkRun();

      expect(run.json).toMatchObject({ ok: true, step: "worker" });
      const finished = await finishedChecks();
      expect(finished).toMatchObject([
        { tier: "full", sha, ok: false, summary: expect.stringContaining("no such Dockerfile") },
      ]);
      const leftover = await cloneDirs();
      expect(leftover).toEqual([]);
    });
  });
});

describe("a worker that is still ending its turn", () => {
  const WAIT_ENV = (limitMs: number) => ({
    ...claude.env,
    TENBOX_SESSION_WAIT_MS: String(limitMs),
  });
  const LIMIT_MS = 400;
  const GENEROUS_LIMIT_MS = 20_000;
  const DONE_AFTER_MS = 300;

  const setWorker = async (state: string) => {
    const real = await files.realPath(taskWorktree);
    await claude.setSessions([
      { id: "bg1", cwd: real, kind: "background", startedAt: 1, pid: 11, state },
    ]);
  };

  const backgroundStarts = async () => {
    const calls = await claude.calls();
    return calls.filter((call) => call.args[0] === "--bg");
  };

  test("the check run waits until the worker is done and then starts the next step", async () => {
    await setup({ checks: { full: { unit: "true" } } });
    await setWorker("working");
    setTimeout(() => void setWorker("done"), DONE_AFTER_MS);

    const run = await tenbox(
      ["check-run", "T-1", "--sha", sha],
      taskWorktree,
      WAIT_ENV(GENEROUS_LIMIT_MS),
    );

    expect(run.json).toMatchObject({ ok: true, step: "pr-worker", claude: { state: "started" } });
    const starts = await backgroundStarts();
    expect(starts).toHaveLength(1);
  });

  test("a worker that stays busy past the limit starts nothing and the log says so", async () => {
    await setup({ checks: { full: { unit: "true" } } });
    await setWorker("working");

    const run = await tenbox(["check-run", "T-1", "--sha", sha], taskWorktree, WAIT_ENV(LIMIT_MS));

    expect(run.json).toMatchObject({ ok: true, step: "pr-worker", claude: { state: "exists" } });
    expect(run.err).toContain("a session of the task is still busy");
    expect(run.err).toContain("tenbox next T-1");
    const starts = await backgroundStarts();
    expect(starts).toEqual([]);
  });
});
