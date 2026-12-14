import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmod } from "node:fs/promises";
import path from "node:path";
import { objects } from "../../domain/utils.ts";
import { files } from "../infra/files.ts";
import { GH_STATE } from "../infra/gh.ts";
import { git } from "../infra/git.ts";
import { type Json, tenbox } from "./cli.ts";
import { type FakeTool, fakeTool } from "./fakeTools.ts";
import { exists } from "./helpers.ts";
import { makeTempProject, type TempProject } from "./tempProject.ts";
import { type FakeTenport, startFakeTenport, TENPORT_TOKEN } from "./tenport.ts";

const BRANCH = "feat/T-1";

interface WalkPullRequest {
  state: string;
  head: string | null;
}

let project: TempProject;
let main: string;
let origin: string;
let taskWorktree: string;
let pullRequest: WalkPullRequest | null = null;

const originBranches = () => git.run(["branch", "--list"], origin);

const unitCheck = (json: Json) => {
  const checks = Array.isArray(json.checks) ? json.checks : [];
  return checks.find((c) => objects.isRecord(c) && c.name === "unit");
};

const walkGh: FakeTool = (args) => {
  const [group] = args;
  if (group === "api") return { stdout: "1\n" };
  if (pullRequest === null) return { exitCode: 1, stderr: "no pull requests found" };
  const view = { state: pullRequest.state, headRefOid: pullRequest.head };
  return { stdout: JSON.stringify(view) };
};

beforeAll(async () => {
  project = await makeTempProject({
    ".gitignore": ".setup-ran\n",
    "check.sh": "echo ok\n",
    "tenbox.yaml":
      "project: demo\nsetup: echo installed > .setup-ran\nchecks:\n  unit: sh ./check.sh\n",
  });
  main = project.mainDir;
  taskWorktree = path.join(project.wtRoot, "demo", "T-1");
  origin = await project.addOrigin();
});

afterAll(async () => {
  await project.remove();
});

describe("one task from start to close", () => {
  test("start makes the worktree and the branch, and runs setup", async () => {
    const r = await tenbox(["start", "T-1", "--no-claude"], main);
    const branch = await git.run(["rev-parse", "--abbrev-ref", "HEAD"], taskWorktree);
    const setupRan = await exists(path.join(taskWorktree, ".setup-ran"));
    expect(r.exitCode).toBe(0);
    expect(r.json).toMatchObject({
      ok: true,
      created: true,
      worktree: taskWorktree,
      branch: BRANCH,
      setup: { state: "ran", command: "echo installed > .setup-ran" },
      agent: { state: "skipped" },
    });
    expect(branch).toBe(BRANCH);
    expect(setupRan).toBe(true);
  });

  test("check passes a commit whose checks exit 0, and Tenport holds two events", async () => {
    await files.write(path.join(taskWorktree, "feature.txt"), "feature\n");
    await git.run(["add", "feature.txt"], taskWorktree);
    await git.run(["commit", "-q", "-m", "feature"], taskWorktree);
    const head = await git.run(["rev-parse", "HEAD"], taskWorktree);
    const r = await tenbox(["check", "T-1"], main);
    expect(r.exitCode).toBe(0);
    expect(r.json).toMatchObject({ ok: true, task_worktree: taskWorktree, sha: head });
    expect(unitCheck(r.json)).toMatchObject({
      command: "sh ./check.sh",
      exit_code: 0,
      rerun_exit_code: null,
    });
    expect(unitCheck(r.json)).not.toHaveProperty("output");
    expect(project.tenport.storedEvents).toHaveLength(2);
  });

  test("close after the merge pulls the base and removes the worktree and both branches", async () => {
    const head = await git.run(["rev-parse", "HEAD"], taskWorktree);
    await git.run(["push", "-q", "-u", "origin", BRANCH], taskWorktree);
    await git.run(["merge", "-q", "--squash", BRANCH], main);
    await git.run(["commit", "-q", "-m", "squash"], main);
    await git.run(["push", "-q", "origin", "main"], main);
    pullRequest = { state: GH_STATE.merged, head };
    fakeTool("gh", walkGh);
    const r = await tenbox(["close", "T-1"], main);
    const worktreeExists = await exists(taskWorktree);
    const localBranches = await git.run(["branch", "--list", BRANCH], main);
    const remoteBranches = await originBranches();
    expect(r.exitCode).toBe(0);
    expect(r.json).toEqual({
      ok: true,
      task: "T-1",
      project: "demo",
      forced: false,
      pull: { base: "main", state: "pulled" },
      session: { state: "skipped" },
      try_session: { state: "skipped" },
      worktree: { path: taskWorktree, state: "removed" },
      branch: { name: BRANCH, state: "deleted" },
      remote_branch: { name: BRANCH, state: "deleted" },
    });
    expect(worktreeExists).toBe(false);
    expect(localBranches).toBe("");
    expect(remoteBranches).not.toContain(BRANCH);
  });
});

describe("one lane from open to handoff", () => {
  const LANE = "thin-tenbox";
  let tenport: FakeTenport;
  let tenportEnv: Record<string, string>;
  const laneTenbox = (args: string[], cwd = main) => tenbox(args, cwd, tenportEnv);

  beforeAll(() => {
    tenport = startFakeTenport();
    tenportEnv = { TENPORT_URL: tenport.url, TENPORT_TOKEN };
  });

  afterAll(() => {
    tenport.stop();
  });

  test("lane show prints the two phases, the task and the handoff", async () => {
    const opened = await laneTenbox(["lane", "open", LANE, "--goal", "Tenbox gets thin"]);
    const laneDir = String(opened.json.lane_dir);
    for (const name of ["Delete the old flow", "Events"])
      await laneTenbox(["phase", "plan", LANE, "--name", name, "--done-when", "PR merged"]);
    await laneTenbox(["phase", "start", LANE, "2"]);
    const taskFlags = ["--project", "demo", "--title", "Cancel", "--description", "d"];
    await laneTenbox(["task", "new", ...taskFlags, "--lane", LANE, "--phase", "2"]);
    const existing = ["task", "add", "T-9", "--project", "demo", "--lane", LANE, "--phase", "2"];
    const added = await laneTenbox(existing);
    const again = await laneTenbox(existing);
    expect(added.json).toEqual({ ok: true, task: "T-9", project: "k7f3qa", lane: LANE, phase: 2 });
    expect(again.json).toMatchObject({ ok: false });
    expect(String(again.json.error)).toContain("the task is in a lane already");
    await laneTenbox(["handoff", "--summary", "Phase 2 started", "--next", "Build T-1"], laneDir);
    const shown = await laneTenbox(["lane", "show", LANE]);
    expect(shown.json).toMatchObject({
      ok: true,
      lane: LANE,
      goal: "Tenbox gets thin",
      phases: [
        { phase: 1, name: "Delete the old flow", state: "planned", tasks: [] },
        {
          phase: 2,
          name: "Events",
          state: "started",
          tasks: [
            {
              project: "k7f3qa",
              project_name: "demo",
              task: "T-1",
              state: "not_started",
              progress: "not_started",
              title: null,
              url: null,
            },
            {
              project: "k7f3qa",
              project_name: "demo",
              task: "T-9",
              state: "not_started",
              progress: "not_started",
              title: null,
              url: null,
            },
          ],
        },
      ],
      handoff: { summary: "Phase 2 started", next: "Build T-1", traps: [], open_questions: [] },
    });
  });
});

describe("errors and debug", () => {
  test("unknown flags are a usage error with exit 2", async () => {
    const r = await tenbox(["start", "T-3", "--bogus"], main);
    expect(r.exitCode).toBe(2);
    expect(r.json).toMatchObject({ ok: false, code: "usage" });
  });
  test("tenbox check with timeout 0 is a usage error with exit 2", async () => {
    const r = await tenbox(["check", "T-3", "--timeout", "0"], main);
    expect(r.exitCode).toBe(2);
    expect(r.json).toMatchObject({ ok: false, code: "usage" });
    expect(String(r.json.error)).toContain("greater than 0");
  });
  test("tenbox ask with timeout 0 is a usage error with exit 2", async () => {
    const r = await tenbox(["ask", "T-3", "--question", "Q", "--timeout", "0"], main);
    expect(r.exitCode).toBe(2);
    expect(r.json).toMatchObject({ ok: false, code: "usage" });
    expect(String(r.json.error)).toContain("greater than 0");
  });
  test("a timeout of 1 is accepted by tenbox check", async () => {
    const r = await tenbox(["check", "T-3", "--timeout", "1"], main);
    expect(r.json.code).not.toBe("usage");
  });
  test("a missing git binary is no-command", async () => {
    const empty = path.join(project.root, "empty-path");
    await files.write(path.join(empty, ".keep"), "");
    const args = ["start", "T-9", "--no-claude", "--no-setup"];
    const r = await tenbox(args, main, { PATH: empty });
    expect(r.exitCode).toBe(1);
    expect(r.json).toMatchObject({ ok: false, code: "no-command" });
    expect(String(r.json.error)).toContain("git");
  });
  test("a TenboxError prints no stack unless TENBOX_DEBUG=1", async () => {
    const unknownCommand = ["bogus"];
    const quiet = await tenbox(unknownCommand, main);
    const debug = await tenbox(unknownCommand, main, { TENBOX_DEBUG: "1" });
    expect(quiet.err).not.toMatch(/^\s+at /m);
    expect(debug.err).toMatch(/^\s+at /m);
  });
  test("an internal error prints its stack", async () => {
    await chmod(project.wtRoot, 0o000);
    try {
      const r = await tenbox(["check", "T-1"], project.root);
      expect(r.json).toMatchObject({ ok: false, code: "internal" });
      expect(r.err).toContain("EACCES");
    } finally {
      await chmod(project.wtRoot, 0o755);
    }
  });
  test("TENBOX_DEBUG=1 logs each run and keeps stdout the same", async () => {
    const args = ["start", "T-2", "--no-claude", "--no-setup"];
    const plain = await tenbox(args, main);
    const debug = await tenbox(args, main, { TENBOX_DEBUG: "1" });
    expect(debug.json).toEqual({ ...plain.json, created: false });
    expect(debug.err).toMatch(/tenbox: run git .* \(cwd .*\) exit \d+ in \d+ ms/);
    expect(plain.err).not.toContain("tenbox: run");
  });
});
