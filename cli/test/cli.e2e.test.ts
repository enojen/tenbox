import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmod } from "node:fs/promises";
import path from "node:path";
import { objects } from "../../domain/utils.ts";
import { files } from "../infra/files.ts";
import { GH_STATE, type GhPrState } from "../infra/gh.ts";
import { git } from "../infra/git.ts";
import { type Json, tenbox } from "./cli.ts";
import { type FakeTool, fakeTool } from "./fakeTools.ts";
import { makeTempProject, type TempProject } from "./tempProject.ts";

const BRANCH = "feat/T-1";
const PR_URL = "https://example.com/pull/1";

interface WalkPr {
  state: GhPrState;
  head: string;
  draft: boolean;
  title: string;
  body: string;
}

let project: TempProject;
let main: string;
let origin: string;
let taskWorktree: string;
let pr: WalkPr | null = null;

const flagOf = (args: string[], name: string): string => args[args.indexOf(name) + 1] ?? "";

const headOf = async (dir: string): Promise<string> => {
  const out = await git.run(["rev-parse", "HEAD"], dir);
  return out.trim();
};

const originBranches = () => git.run(["branch", "--list"], origin);

const unitCheck = (json: Json) => {
  const checks = Array.isArray(json.checks) ? json.checks : [];
  return checks.find((c) => objects.isRecord(c) && c.name === "unit");
};

const walkGh: FakeTool = (args) => {
  const [group, action] = args;
  if (group === "api") return { stdout: "1\n" };
  if (action === "create") {
    pr = {
      state: GH_STATE.open,
      head: "",
      draft: args.includes("--draft"),
      title: flagOf(args, "--title"),
      body: flagOf(args, "--body"),
    };
    return {};
  }
  if (action === "list") return { stdout: JSON.stringify(listedPrs()) };
  if (pr === null) return { code: 1, stderr: "no pull requests found" };
  const view = { state: pr.state, headRefOid: pr.head, createdAt: "2026-01-01T00:00:00Z" };
  return { stdout: JSON.stringify(view) };
};

function listedPrs(): Json[] {
  if (pr === null) return [];
  const { state, draft, body } = pr;
  return [{ number: 1, url: PR_URL, isDraft: draft, state, body, headRefName: BRANCH }];
}

beforeAll(async () => {
  project = await makeTempProject({
    ".gitignore": ".setup-ran\n",
    "check.sh": "echo ' FAIL  old.test.ts > legacy'\nexit 1\n",
    "tenbox.yaml":
      "project: demo\nsetup: echo installed > .setup-ran\nchecks:\n  unit: sh ./check.sh\n",
  });
  main = project.mainDir;
  taskWorktree = path.join(project.wtRoot, "demo", "T-1");
  origin = path.join(project.root, "origin.git");
  await git.run(["init", "-q", "--bare", "-b", "main", origin], project.root);
  await git.run(["remote", "add", "origin", origin], main);
  await git.run(["push", "-q", "origin", "main"], main);
});

afterAll(async () => {
  await project.remove();
});

describe("one task from start to close", () => {
  test("start makes the worktree, the branch and task.md, and runs setup", async () => {
    const r = await tenbox(["start", "T-1", "--title", "First task", "--no-claude"], main);
    const branch = await git.run(["rev-parse", "--abbrev-ref", "HEAD"], taskWorktree);
    const taskMd = await files.read(path.join(taskWorktree, ".tenbox", "task.md"));
    const setupRan = await files.exists(path.join(taskWorktree, ".setup-ran"));
    expect(r.code).toBe(0);
    expect(r.json).toMatchObject({
      ok: true,
      created: true,
      worktree: taskWorktree,
      branch: BRANCH,
      setup: { state: "ran", cmd: "echo installed > .setup-ran" },
      claude: { state: "skipped" },
    });
    expect(branch).toBe(BRANCH);
    expect(taskMd).toContain("# T-1 · First task");
    expect(setupRan).toBe(true);
  });

  test("check passes a commit whose only failure line is in the baseline of the base", async () => {
    await files.write(path.join(taskWorktree, "feature.txt"), "feature\n");
    await git.run(["add", "feature.txt"], taskWorktree);
    await git.run(["commit", "-q", "-m", "feature"], taskWorktree);
    const head = await headOf(taskWorktree);
    const r = await tenbox(["check", "T-1"], main);
    const written = await files.exists(path.join(taskWorktree, ".tenbox", "checks.json"));
    expect(r.code).toBe(0);
    expect(r.json).toMatchObject({ ok: true, worktree: taskWorktree, commit: head });
    expect(unitCheck(r.json)).toMatchObject({
      failures: 1,
      new_failures: [],
      baseline: { source: "base" },
    });
    expect(written).toBe(true);
  });

  test("pr pushes the branch and creates a draft PR with the check summary", async () => {
    fakeTool("gh", walkGh);
    const r = await tenbox(["pr", "T-1"], main);
    const branches = await originBranches();
    expect(r.code).toBe(0);
    expect(r.json).toEqual({
      ok: true,
      task: "T-1",
      branch: BRANCH,
      state: "created",
      pr: { number: 1, url: PR_URL, draft: true },
    });
    expect(branches).toContain(BRANCH);
    expect(pr?.title).toBe("T-1 · First task");
    expect(pr?.body).toBe("## Checks\n\n### fast tier\n\nall 1 check(s) pass with no new failures");
  });

  test("close after the merge pulls the base and removes the worktree and both branches", async () => {
    const head = await headOf(taskWorktree);
    await git.run(["merge", "-q", "--squash", BRANCH], main);
    await git.run(["commit", "-q", "-m", "squash"], main);
    await git.run(["push", "-q", "origin", "main"], main);
    pr = { state: GH_STATE.merged, head, draft: false, title: "", body: "" };
    fakeTool("gh", walkGh);
    const r = await tenbox(["close", "T-1"], main);
    const worktreeExists = await files.exists(taskWorktree);
    const localBranches = await git.run(["branch", "--list", BRANCH], main);
    const remoteBranches = await originBranches();
    expect(r.code).toBe(0);
    expect(r.json).toEqual({
      ok: true,
      task: "T-1",
      project: "demo",
      forced: false,
      pull: { base: "main", state: "pulled" },
      session: { state: "skipped" },
      worktree: { path: taskWorktree, state: "removed" },
      branch: { name: BRANCH, state: "deleted" },
      remote_branch: { name: BRANCH, state: "deleted" },
      tracker: { kind: "none", status: "skipped" },
    });
    expect(worktreeExists).toBe(false);
    expect(localBranches).toBe("");
    expect(remoteBranches).not.toContain(BRANCH);
  });
});

describe("errors and debug", () => {
  test("unknown flags are a usage error with exit 2", async () => {
    const r = await tenbox(["start", "T-3", "--bogus"], main);
    expect(r.code).toBe(2);
    expect(r.json).toMatchObject({ ok: false, code: "usage" });
  });
  test("a missing git binary is no-command", async () => {
    const empty = path.join(project.root, "empty-path");
    await files.write(path.join(empty, ".keep"), "");
    const args = ["start", "T-9", "--title", "x", "--no-claude", "--no-setup"];
    const r = await tenbox(args, main, { PATH: empty });
    expect(r.code).toBe(1);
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
  test("a name an object has, like constructor, is an unknown command", async () => {
    const r = await tenbox(["constructor"], main);
    expect(r.code).toBe(2);
    expect(r.json).toMatchObject({
      ok: false,
      code: "usage",
      error: "unknown command: constructor",
    });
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
    const args = ["start", "T-2", "--title", "Second task", "--no-claude", "--no-setup"];
    const plain = await tenbox(args, main);
    const debug = await tenbox(args, main, { TENBOX_DEBUG: "1" });
    expect(debug.json).toEqual({ ...plain.json, created: false });
    expect(debug.err).toMatch(/tenbox: run git .* \(cwd .*\) exit \d+ in \d+ ms/);
    expect(plain.err).not.toContain("tenbox: run");
  });
});
