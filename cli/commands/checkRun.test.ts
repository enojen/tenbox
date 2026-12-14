import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { NextStep, TaskState } from "../../domain/events.ts";
import { files } from "../infra/files.ts";
import { git } from "../infra/git.ts";
import { type FakeClaude, makeFakeClaude, tenbox } from "../test/cli.ts";
import { fakeDocker } from "../test/fakeTools.ts";
import { writeTaskEvent } from "../test/helpers.ts";
import { makeTempProject, type TempProject } from "../test/tempProject.ts";
import { foldedTaskOf } from "../test/tenport.ts";

const GATE_ID = "019a0000-0000-7000-8000-00000000ga7e";
const CLONE_PREFIX = "tenbox-check-run-";

let project: TempProject;
let taskWorktree: string;
let claude: FakeClaude;
let sha: string;

const BUILD_ONLY_COMPOSE = 'services:\n  api:\n    build: .\n    ports:\n      - "8080:3000"\n';

async function setup(manifest: Record<string, unknown>, compose?: string | null): Promise<void> {
  const composeFile = compose === undefined ? BUILD_ONLY_COMPOSE : compose;
  project = await makeTempProject({
    "tenbox.yaml": JSON.stringify({ project: "demo", id: "k7f3qa", ...manifest }),
    ...(composeFile === null ? {} : { "compose.yaml": composeFile }),
  });
  await tenbox(["start", "T-1", "--no-claude", "--no-setup"], project.mainDir);
  taskWorktree = path.join(project.wtRoot, "demo", "T-1");
  claude = await makeFakeClaude(project.root);
  await files.write(path.join(taskWorktree, "tracked.txt"), "tracked\n");
  await git.run(["add", "-A"], taskWorktree);
  await git.run(["commit", "-m", "work"], taskWorktree);
  sha = await git.run(["rev-parse", "HEAD"], taskWorktree);
  await files.write(path.join(taskWorktree, "untracked.txt"), "untracked\n");
  writeTaskEvent(project.tenport, { id: GATE_ID, type: "gate.passed", sha });
  project.tenport.setFoldedTask((stored) =>
    foldedTaskOf({ step: stepAfter(stored), sha, gaps: [], state: tryRecordOf(stored) }),
  );
}

function tryRecordOf(stored: Record<string, unknown>[]): Partial<TaskState> {
  const written = stored.findLast((event) => event.type === "try.written");
  if (written === undefined) return { try_record: null };
  if (Array.isArray(written.scenarios)) return { try_record: { scenarios: written.scenarios } };
  return { try_record: { none: true, reason: String(written.reason) } };
}

function stepAfter(stored: Record<string, unknown>[]): NextStep {
  const full = stored.findLast((event) => event.type === "check.finished" && event.tier === "full");
  if (full === undefined) return "check";
  if (full.ok !== true) return "worker";
  const scenarios = stored.some((event) => event.type === "try.written" && "scenarios" in event);
  return scenarios ? "try" : "pr-worker";
}

const checkRun = () => tenbox(["check-run", "T-1", "--sha", sha], taskWorktree, claude.env);

const finishedChecks = async () => {
  const logged = project.tenport.storedEvents;
  return logged.filter((event) => event.type === "check.finished");
};

const allCloneDirs = async () => {
  const names = await readdir(os.tmpdir());
  return names.filter((name) => name.startsWith(CLONE_PREFIX));
};

let cloneDirsBefore: string[];

const cloneDirs = async () => {
  const names = await allCloneDirs();
  return names.filter((name) => !cloneDirsBefore.includes(name));
};

beforeEach(async () => {
  cloneDirsBefore = await allCloneDirs();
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

    expect(run.json).toMatchObject({ ok: true, step: "pr-worker", agent: { state: "started" } });
    const finished = await finishedChecks();
    expect(finished).toMatchObject([
      { tier: "full", sha, ok: true, summary: "the fake Tenport: all pass" },
    ]);
    const leftover = await cloneDirs();
    expect(leftover).toEqual([]);
    const calls = await claude.calls();
    expect(calls.filter((call) => call.args[0] === "--bg")).toHaveLength(1);
  });

  test("a red full check writes a red check.finished and starts the worker", async () => {
    await setup({ checks: { full: { e2e: "exit 3" } } });

    const run = await checkRun();

    expect(run.json).toMatchObject({ ok: true, step: "worker", agent: { state: "started" } });
    const finished = await finishedChecks();
    expect(finished).toMatchObject([
      { tier: "full", sha, ok: false, summary: "the fake Tenport: e2e" },
    ]);
    const leftover = await cloneDirs();
    expect(leftover).toEqual([]);
  });

  test("check-run sends the end of the output of the last run of each check", async () => {
    await setup({
      checks: {
        full: {
          e2e: "seq 1 250; echo boom; exit 3",
          fine: "echo fine",
        },
      },
    });

    await checkRun();

    const finished = await finishedChecks();
    expect(finished).toMatchObject([
      {
        checks: [
          {
            name: "e2e",
            exit_code: 3,
            rerun_exit_code: 3,
            output: expect.stringMatching(/\n250\nboom\n$/),
          },
          { name: "fine", exit_code: 0, rerun_exit_code: null, output: "fine\n" },
        ],
      },
    ]);
  });

  test("a green full check writes no output", async () => {
    await setup({ checks: { full: { unit: "echo loud" } } });

    await checkRun();

    const [green] = await finishedChecks();
    expect(green).not.toHaveProperty("output");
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
    writeTaskEvent(project.tenport, { id: `${GATE_ID}x`, type: "gate.passed", sha });

    const run = await checkRun();

    expect(run.json).toMatchObject({ ok: true, step: "worker" });
    const finished = await finishedChecks();
    expect(finished).toMatchObject([{ tier: "full", sha, ok: false }]);
    const leftover = await cloneDirs();
    expect(leftover).toEqual([]);
  });

  describe("the Try image", () => {
    const writeScenarios = () =>
      writeTaskEvent(project.tenport, { id: "019a-try-1", type: "try.written", scenarios: ["s"] });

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

    test("check-run reads the scenarios from the task state of Tenport", async () => {
      await setup({ checks: { full: { unit: "true" } } });
      await writeScenarios();
      fakeDocker();
      project.tenport.requests().length = 0;

      await checkRun();

      const paths = project.tenport.requests().map((request) => request.path);
      expect(paths).toContain("/tasks/T-1/state");
    });

    test("without scenarios or after a no Try record no image is built", async () => {
      await setup({ checks: { full: { unit: "true" } } });
      writeTaskEvent(project.tenport, {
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

    test("no image is built when no compose service has build", async () => {
      const compose = `services:
  tenport:
    image: ghcr.io/enojen/tenport-try@sha256:abc
    ports: ["8080:3000"]
`;
      await setup({ try: { service: "tenport" }, checks: { full: { unit: "true" } } }, compose);
      await writeScenarios();
      const calls = fakeDocker();

      const run = await checkRun();

      expect(run.json).toMatchObject({ ok: true, step: "try" });
      expect(calls.filter((call) => call[0] === "build")).toEqual([]);
    });

    test("no image is built when the manifest says try.runtime is none", async () => {
      await setup({ try: { runtime: "none" }, checks: { full: { unit: "true" } } });
      await writeScenarios();
      const calls = fakeDocker();

      const run = await checkRun();

      expect(run.json).toMatchObject({ ok: true, step: "try" });
      expect(calls.filter((call) => call[0] === "build")).toEqual([]);
    });

    test("a red full tier builds no image", async () => {
      await setup({ checks: { full: { e2e: "exit 3" } } });
      await writeScenarios();
      const calls = fakeDocker();

      await checkRun();

      expect(calls).toEqual([]);
    });

    test("a failed build sends a second, red full check with the reason in the summary", async () => {
      await setup({ checks: { full: { unit: "true" } } });
      await writeScenarios();
      fakeDocker(() => ({ exitCode: 1, stderr: "no such Dockerfile" }));

      const run = await checkRun();

      expect(run.json).toMatchObject({ ok: true, step: "worker" });
      const finished = await finishedChecks();
      expect(finished).toMatchObject([
        { tier: "full", sha, ok: true },
        { tier: "full", sha, ok: false, summary: expect.stringContaining("no such Dockerfile") },
      ]);
      const leftover = await cloneDirs();
      expect(leftover).toEqual([]);
    });

    test("a build that passes its time limit makes the full check red and says in the summary that the build was stopped", async () => {
      await setup({ checks: { full: { unit: "true" } } });
      await writeScenarios();
      fakeDocker(() => ({
        exitCode: 143,
        stderr: "#13 476.3    Compiling kube v5.1.0\n",
        timedOut: true,
      }));

      await checkRun();

      const finished = await finishedChecks();
      const stopped = "docker build failed: stopped after 45 minutes, its time limit";
      const summary = `${stopped}; the last lines:\n#13 476.3    Compiling kube v5.1.0`;
      expect(finished).toMatchObject([{ ok: true }, { ok: false, summary }]);
    });

    test("a build that prints nothing for its silence limit makes the full check red and says so in the summary", async () => {
      await setup({ checks: { full: { unit: "true" } } });
      await writeScenarios();
      fakeDocker(() => ({
        exitCode: 143,
        stderr: "#13 476.3    Compiling kube v5.1.0\n",
        timedOut: true,
        silenceTimedOut: true,
      }));

      await checkRun();

      const finished = await finishedChecks();
      const stopped = "docker build failed: printed nothing for 10 minutes, its silence limit";
      const summary = `${stopped}; the last lines:\n#13 476.3    Compiling kube v5.1.0`;
      expect(finished).toMatchObject([{ ok: true }, { ok: false, summary }]);
    });
  });

  describe("the backing services", () => {
    const WITH_DB = `services:
  db:
    image: postgres:17
    ports: ["5432:5432"]
  app:
    build: .
    ports: ["3000:3000"]
    depends_on: [db]
`;
    const ranFile = path.join(os.tmpdir(), `ran-marker-${process.pid}.txt`);
    const recordRan = () => files.read(ranFile);

    test("only the services with image start before the full tier and stop after it", async () => {
      await files.remove(ranFile);
      await setup({ checks: { full: { unit: `echo ran > ${ranFile}` } } }, WITH_DB);
      const ranWhen: Record<string, string | null> = {};
      const calls = fakeDocker(async (args) => {
        ranWhen[args.includes("up") ? "up" : "down"] = await recordRan();
        return {};
      });

      const run = await checkRun();

      expect(run.json).toMatchObject({ ok: true, step: "pr-worker" });
      expect(calls).toHaveLength(2);
      expect(calls[0]?.slice(0, 2)).toEqual(["compose", "-p"]);
      expect(calls[0]?.[2]).toBe("tenbox-check-demo-t-1");
      expect(calls[0]?.slice(-4)).toEqual(["up", "-d", "--wait", "db"]);
      expect(calls[1]).toEqual(["compose", "-p", "tenbox-check-demo-t-1", "down", "-v"]);
      expect(ranWhen.up).toBeNull();
      expect(ranWhen.down).toBe("ran\n");
      const finished = await finishedChecks();
      expect(finished).toMatchObject([{ tier: "full", sha, ok: true }]);
      await files.remove(ranFile);
    });

    test("a red check still stops the services", async () => {
      await setup({ checks: { full: { unit: "exit 3" } } }, WITH_DB);
      const calls = fakeDocker();

      await checkRun();

      expect(calls.map((call) => call.at(-1))).toEqual(["db", "-v"]);
      const finished = await finishedChecks();
      expect(finished).toMatchObject([{ tier: "full", sha, ok: false }]);
    });

    test("a failed start is a red check.finished with the reason, and the services are stopped", async () => {
      await setup({ checks: { full: { unit: "true" } } }, WITH_DB);
      const calls = fakeDocker((args) =>
        args.includes("up") ? { exitCode: 1, stderr: "pull access denied" } : {},
      );

      const run = await checkRun();

      expect(run.json).toMatchObject({ ok: true, step: "worker" });
      expect(calls.map((call) => call.at(-1))).toEqual(["db", "-v"]);
      const finished = await finishedChecks();
      expect(finished).toMatchObject([
        { tier: "full", sha, ok: false, summary: expect.stringContaining("pull access denied") },
      ]);
    });

    test("a host port that differs from the container port is a red check.finished that names the service", async () => {
      const different = WITH_DB.replace("5432:5432", "5433:5432");
      await setup({ checks: { full: { unit: "true" } } }, different);
      const calls = fakeDocker();

      await checkRun();

      expect(calls).toEqual([]);
      const finished = await finishedChecks();
      expect(finished).toMatchObject([
        { tier: "full", sha, ok: false, summary: expect.stringContaining("db") },
      ]);
    });

    test("the try service of the manifest at the checked sha is no backing service", async () => {
      const compose = `services:
  tenport:
    image: ghcr.io/enojen/tenport-try@sha256:abc
    ports: ["18080:8080"]
`;
      await setup({ checks: { full: { unit: "true" } } }, compose);
      const manifest = {
        project: "demo",
        id: "k7f3qa",
        checks: { full: { unit: "true" } },
        try: { service: "tenport" },
      };
      await files.write(path.join(taskWorktree, "tenbox.yaml"), JSON.stringify(manifest));
      await git.run(["commit", "-am", "name the try service"], taskWorktree);
      sha = await git.run(["rev-parse", "HEAD"], taskWorktree);
      writeTaskEvent(project.tenport, { id: GATE_ID, type: "gate.passed", sha });
      const calls = fakeDocker();

      const run = await checkRun();

      expect(run.json).toMatchObject({ ok: true, step: "pr-worker" });
      expect(calls).toEqual([]);
      const finished = await finishedChecks();
      expect(finished).toMatchObject([{ tier: "full", sha, ok: true }]);
    });

    test("no compose.yaml, or no service with image, starts nothing", async () => {
      await setup({ checks: { full: { unit: "true" } } }, null);
      const calls = fakeDocker();

      const run = await checkRun();

      expect(run.json).toMatchObject({ ok: true, step: "pr-worker" });
      expect(calls).toEqual([]);
      await project.remove();

      await setup({ checks: { full: { unit: "true" } } });
      const buildOnlyCalls = fakeDocker();
      await checkRun();
      expect(buildOnlyCalls).toEqual([]);
    });
  });
});
