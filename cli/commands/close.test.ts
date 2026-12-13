import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { taskClosed } from "../../domain/events.ts";
import { taskId } from "../../domain/ids.ts";
import { taskDir } from "../../domain/taskDirs.ts";
import { events } from "../application/events.ts";
import { manifests } from "../application/manifests.ts";
import { files } from "../infra/files.ts";
import { git } from "../infra/git.ts";
import { type CliRun, makeFakeClaude, tenbox } from "../test/cli.ts";
import { type FakeTool, fakeTool } from "../test/fakeTools.ts";
import { exists, readJsonFile } from "../test/helpers.ts";
import { makeTempProject, type TempProject } from "../test/tempProject.ts";

const HTTP_SERVER_ERROR = 500;

let project: TempProject;
let taskWorktree: string;
let kept: string;

async function setup(): Promise<void> {
  project = await makeTempProject({ "tenbox.yaml": "project: demo\n", "a.txt": "a\n" });
  taskWorktree = path.join(project.wtRoot, "demo", "T-1");
  await tenbox(["start", "T-1", "--no-claude"], project.mainDir);
  const id = await manifests.ensureId(project.mainDir);
  kept = taskDir(project.tenboxHome, id, taskId("T-1"));
}

const closeT1 = (...flags: string[]) => tenbox(["close", "T-1", ...flags], project.mainDir);
const branchList = () => git.run(["branch", "--list", "feat/T-1"], project.mainDir);
const commitOn = async (dir: string, name: string) => {
  await files.write(path.join(dir, name), "x\n");
  await git.run(["add", name], dir);
  await git.run(["commit", "-q", "-m", name], dir);
};

async function expectUntouched(run: CliRun): Promise<void> {
  expect([run.exitCode, run.json.ok]).toEqual([1, false]);
  const worktreeIsDir = await files.isDir(taskWorktree);
  const linkExists = await exists(path.join(taskWorktree, ".tenbox"));
  const branches = await branchList();
  expect(worktreeIsDir).toBe(true);
  expect(linkExists).toBe(true);
  expect(branches).not.toBe("");
}

afterEach(async () => {
  await project.remove();
});

describe("tenbox close", () => {
  test("start and close send task.started and task.closed to Tenport", async () => {
    project = await makeTempProject({ "tenbox.yaml": "project: demo\n", "a.txt": "a\n" });
    await tenbox(["start", "T-1", "--no-claude"], project.mainDir);
    await closeT1();
    const id = await manifests.ensureId(project.mainDir);
    const [started, closed] = project.tenport.events();
    expect(started).toMatchObject({
      type: "task.started",
      project: id,
      task: "T-1",
      branch: "feat/T-1",
      base: "main",
    });
    expect(closed).toMatchObject({ type: "task.closed", project: id, task: "T-1" });
    expect(project.tenport.events()).toHaveLength(2);
  });

  test("a task that Tenport closed already is closed again, and the worktree and the branch go", async () => {
    await setup();
    const id = await manifests.ensureId(project.mainDir);
    if (id !== undefined) await events.save(taskClosed({ project: id, task: taskId("T-1") }));
    const run = await closeT1();
    const worktreeExists = await exists(taskWorktree);
    const branches = await branchList();
    expect([run.exitCode, run.json.ok]).toEqual([0, true]);
    expect(worktreeExists).toBe(false);
    expect(branches).toBe("");
  });

  test("closes a clean task and removes worktree and branch, the task dir stays", async () => {
    await setup();
    const run = await closeT1();
    expect([run.exitCode, run.json.ok]).toEqual([0, true]);
    const keptIsDir = await files.isDir(kept);
    const worktreeExists = await exists(taskWorktree);
    const worktreeList = await git.run(["worktree", "list"], project.mainDir);
    const branches = await branchList();
    expect(keptIsDir).toBe(true);
    expect(run.json).toEqual({
      ok: true,
      task: "T-1",
      project: "demo",
      forced: false,
      pull: { base: "main", state: "skipped" },
      session: { state: "skipped" },
      try_session: { state: "skipped" },
      worktree: { path: taskWorktree, state: "removed" },
      branch: { name: "feat/T-1", state: "deleted" },
      remote_branch: { name: "feat/T-1", state: "skipped" },
    });
    expect(worktreeExists).toBe(false);
    expect(worktreeList).not.toContain("T-1");
    expect(branches).toBe("");
  });

  test("stops the try agent's session, whose dir is already gone, and leaves no dir behind", async () => {
    await setup();
    const claude = await makeFakeClaude(project.root);
    const id = await manifests.ensureId(project.mainDir);
    const tryDir = path.join(project.tenboxHome, "try", `${id}-T-1`);
    await claude.setSessions([
      { id: "bg-try", cwd: tryDir, kind: "background", startedAt: 1, pid: 1, status: "idle" },
    ]);
    const run = await tenbox(["close", "T-1"], project.mainDir, claude.env);
    const calls = await claude.calls();
    expect(run.json).toMatchObject({
      session: { state: "skipped" },
      try_session: { state: "stopped" },
    });
    expect(calls.map((call) => call.args)).toContainEqual(["stop", "bg-try"]);
    const tryDirExists = await exists(tryDir);
    expect(tryDirExists).toBe(false);
  });

  test("a worktree folder deleted by hand still closes and the branch is deleted", async () => {
    await setup();
    await rm(taskWorktree, { recursive: true, force: true });
    const run = await closeT1();
    const worktreeList = await git.run(["worktree", "list"], project.mainDir);
    const branches = await branchList();
    expect([run.exitCode, run.json.ok]).toEqual([0, true]);
    expect(run.json).toMatchObject({
      worktree: { state: "skipped" },
      branch: { state: "deleted" },
    });
    expect(worktreeList).not.toContain("T-1");
    expect(branches).toBe("");
  });

  test("a tracked change or an untracked file stops the close with dirty-worktree", async () => {
    await setup();
    await files.write(path.join(taskWorktree, "a.txt"), "changed\n");
    const trackedRun = await closeT1();
    await expectUntouched(trackedRun);
    expect(trackedRun.json.code).toBe("dirty-worktree");
    await git.run(["checkout", "a.txt"], taskWorktree);
    await files.write(path.join(taskWorktree, "new.txt"), "new\n");
    const untrackedRun = await closeT1();
    await expectUntouched(untrackedRun);
    expect(untrackedRun.json.code).toBe("dirty-worktree");
  });

  test("a commit that is not on main stops the close", async () => {
    await setup();
    await commitOn(taskWorktree, "b.txt");
    const run = await closeT1();
    await expectUntouched(run);
  });

  test("a squash-merged branch closes without --force", async () => {
    await setup();
    await commitOn(taskWorktree, "b.txt");
    await git.run(["merge", "--squash", "feat/T-1"], project.mainDir);
    await git.run(["commit", "-q", "-m", "squash"], project.mainDir);
    await commitOn(project.mainDir, "c.txt");
    const run = await closeT1();
    const branches = await branchList();
    expect([run.exitCode, run.json.ok]).toEqual([0, true]);
    expect(branches).toBe("");
  });

  describe("asks GitHub through gh", () => {
    const FALLBACK_LINE = "tenbox close: gh pr view failed, using the test merge";

    const ghSays = (state: string, head: string | null, parents = "1"): FakeTool => {
      const view = { state, headRefOid: head, mergeCommit: { oid: "m1" } };
      return (args) => ({ stdout: args[0] === "api" ? parents : JSON.stringify(view) });
    };

    async function squashThenConflict(): Promise<string> {
      await files.write(path.join(taskWorktree, "a.txt"), "branch\n");
      await git.run(["commit", "-q", "-am", "branch"], taskWorktree);
      const head = await git.run(["rev-parse", "HEAD"], taskWorktree);
      await git.run(["merge", "--squash", "feat/T-1"], project.mainDir);
      await git.run(["commit", "-q", "-m", "squash"], project.mainDir);
      await files.write(path.join(project.mainDir, "a.txt"), "later\n");
      await git.run(["commit", "-q", "-am", "later"], project.mainDir);
      return head;
    }

    test("a MERGED PR with the branch head closes although main changed the same lines", async () => {
      await setup();
      const head = await squashThenConflict();
      fakeTool("gh", ghSays("MERGED", head));
      const run = await closeT1();
      const worktreeExists = await exists(taskWorktree);
      const branches = await branchList();
      expect([run.exitCode, run.json.ok]).toEqual([0, true]);
      expect(run.err).not.toContain(FALLBACK_LINE);
      expect(worktreeExists).toBe(false);
      expect(branches).toBe("");
    });

    test("a commit after the PR head is refused", async () => {
      await setup();
      const head = await squashThenConflict();
      await commitOn(taskWorktree, "later.txt");
      fakeTool("gh", ghSays("MERGED", head));
      const run = await closeT1();
      await expectUntouched(run);
      expect(run.json).toMatchObject({ code: "unmerged" });
    });

    test("an OPEN or CLOSED PR is refused, even when the test merge would pass", async () => {
      await setup();
      await commitOn(taskWorktree, "b.txt");
      await git.run(["merge", "--squash", "feat/T-1"], project.mainDir);
      await git.run(["commit", "-q", "-m", "squash"], project.mainDir);
      const head = await git.run(["rev-parse", "feat/T-1"], project.mainDir);
      for (const state of ["OPEN", "CLOSED"]) {
        fakeTool("gh", ghSays(state, head));
        const run = await closeT1();
        await expectUntouched(run);
        expect(run.json).toMatchObject({ code: "unmerged" });
      }
    });

    test("a gh that fails uses the test merge and says so on stderr", async () => {
      await setup();
      await commitOn(taskWorktree, "b.txt");
      fakeTool("gh", () => ({ exitCode: 1, stderr: "no pull requests found" }));
      const refused = await closeT1();
      await expectUntouched(refused);
      expect(refused.err).toContain(FALLBACK_LINE);
      await git.run(["merge", "--squash", "feat/T-1"], project.mainDir);
      await git.run(["commit", "-q", "-m", "squash"], project.mainDir);
      const closed = await closeT1();
      expect([closed.exitCode, closed.json.ok]).toEqual([0, true]);
    });

    test("without gh in PATH the test merge decides and stderr says so", async () => {
      await setup();
      await commitOn(taskWorktree, "b.txt");
      const run = await closeT1();
      await expectUntouched(run);
      expect(run.err).toContain(FALLBACK_LINE);
    });

    test("--force does not call gh", async () => {
      await setup();
      await commitOn(taskWorktree, "b.txt");
      const calls: string[][] = [];
      fakeTool("gh", (args) => {
        calls.push(args);
        return { exitCode: 1 };
      });
      const run = await closeT1("--force");
      expect([run.exitCode, run.json.ok]).toEqual([0, true]);
      expect(calls).toEqual([]);
    });

    async function addOrigin(): Promise<string> {
      const origin = await project.addOrigin();
      await git.run(["push", "-q", "origin", "feat/T-1"], project.mainDir);
      return origin;
    }

    async function advanceOrigin(origin: string): Promise<void> {
      const other = path.join(project.root, "other");
      await git.run(["clone", "-q", origin, other], project.root);
      await commitOn(other, "upstream.txt");
      await git.run(["push", "-q", "origin", "main"], other);
    }

    async function mergedOnGithub(parents = "1"): Promise<string> {
      await commitOn(taskWorktree, "b.txt");
      const head = await git.run(["rev-parse", "HEAD"], taskWorktree);
      fakeTool("gh", ghSays("MERGED", head, parents));
      return addOrigin();
    }

    const remoteHeads = (origin: string) => git.run(["branch", "--list"], origin);

    async function pushFromOtherClone(origin: string): Promise<string> {
      const other = path.join(project.root, "other-branch");
      await git.run(["clone", "-q", "-b", "feat/T-1", origin, other], project.root);
      await commitOn(other, "remote.txt");
      await git.run(["push", "-q", "origin", "feat/T-1"], other);
      return git.run(["rev-parse", "HEAD"], other);
    }

    test("close fast-forwards a task branch pushed from another clone", async () => {
      await setup();
      const origin = await addOrigin();
      const head = await pushFromOtherClone(origin);
      fakeTool("gh", ghSays("MERGED", head));
      const run = await closeT1();
      const worktreeIsDir = await files.isDir(taskWorktree);
      const branches = await branchList();
      expect([run.exitCode, run.json.ok]).toEqual([0, true]);
      expect(worktreeIsDir).toBe(false);
      expect(branches).toBe("");
    });

    test("close keeps a branch that is ahead of origin", async () => {
      await setup();
      const origin = await addOrigin();
      const originHead = await git.run(["rev-parse", "feat/T-1"], origin);
      await commitOn(taskWorktree, "local.txt");
      const localHead = await git.run(["rev-parse", "feat/T-1"], project.mainDir);
      fakeTool("gh", ghSays("MERGED", originHead));
      const run = await closeT1();
      await expectUntouched(run);
      const after = await git.run(["rev-parse", "feat/T-1"], project.mainDir);
      expect(run.json).toMatchObject({ code: "unmerged" });
      expect(after).toBe(localHead);
    });

    test("close goes on when the remote branch is gone", async () => {
      await setup();
      await project.addOrigin();
      const run = await closeT1();
      expect([run.exitCode, run.json.ok]).toEqual([0, true]);
    });

    test("a merge commit is refused and nothing changes", async () => {
      await setup();
      const origin = await mergedOnGithub("2");
      const run = await closeT1();
      await expectUntouched(run);
      const heads = await remoteHeads(origin);
      expect(run.json).toMatchObject({ code: "merge-commit" });
      expect(heads).toContain("feat/T-1");
    });

    test("a merge commit whose head is in origin/main closes like a squash merge", async () => {
      await setup();
      const origin = await mergedOnGithub("2");
      await git.run(["merge", "--no-ff", "-q", "-m", "merge", "feat/T-1"], project.mainDir);
      await git.run(["push", "-q", "origin", "main"], project.mainDir);
      const run = await closeT1();
      const heads = await remoteHeads(origin);
      expect(run.json).toMatchObject({ ok: true, remote_branch: { state: "deleted" } });
      const worktreeIsDir = await files.isDir(taskWorktree);
      expect(worktreeIsDir).toBe(false);
      expect(heads).not.toContain("feat/T-1");
    });

    test("a merge commit whose head is not in origin/main is refused with the reason", async () => {
      await setup();
      await mergedOnGithub("2");
      const run = await closeT1();
      await expectUntouched(run);
      expect(run.json).toMatchObject({ code: "merge-commit" });
      expect(String(run.json.error)).toContain("not in origin/main");
    });

    test("a merge commit PR whose gh head differs from the branch head closes when the head is in origin/main", async () => {
      await setup();
      await commitOn(taskWorktree, "b.txt");
      const origin = await addOrigin();
      fakeTool("gh", ghSays("MERGED", "0".repeat(40), "2"));
      await git.run(["merge", "--no-ff", "-q", "-m", "merge", "feat/T-1"], project.mainDir);
      await git.run(["push", "-q", "origin", "main"], project.mainDir);
      const run = await closeT1();
      const heads = await remoteHeads(origin);
      const worktreeIsDir = await files.isDir(taskWorktree);
      expect(run.json).toMatchObject({
        ok: true,
        pull: { state: "pulled" },
        remote_branch: { state: "deleted" },
      });
      expect(worktreeIsDir).toBe(false);
      expect(heads).not.toContain("feat/T-1");
    });

    test("without a PR a head in origin/main closes although the test merge into local main fails", async () => {
      await setup();
      await files.write(path.join(taskWorktree, "a.txt"), "branch\n");
      await git.run(["commit", "-q", "-am", "branch"], taskWorktree);
      const origin = await addOrigin();
      await git.run(["merge", "--no-ff", "-q", "-m", "merge", "feat/T-1"], project.mainDir);
      await git.run(["push", "-q", "origin", "main"], project.mainDir);
      await git.run(["reset", "-q", "--hard", "HEAD~1"], project.mainDir);
      await files.write(path.join(project.mainDir, "a.txt"), "local\n");
      await git.run(["commit", "-q", "-am", "local"], project.mainDir);
      fakeTool("gh", () => ({ exitCode: 1 }));
      const run = await closeT1();
      const heads = await remoteHeads(origin);
      expect(run.json).toMatchObject({
        ok: true,
        pull: { state: "skipped" },
        remote_branch: { state: "skipped" },
      });
      expect(heads).toContain("feat/T-1");
    });

    test("a head not in origin/main is still refused as unmerged", async () => {
      await setup();
      await commitOn(taskWorktree, "b.txt");
      const origin = await addOrigin();
      fakeTool("gh", ghSays("MERGED", "0".repeat(40)));
      const run = await closeT1();
      await expectUntouched(run);
      const heads = await remoteHeads(origin);
      expect(run.json).toMatchObject({ code: "unmerged" });
      expect(heads).toContain("feat/T-1");
    });

    test("a parent count that is not a number is the error gh and nothing changes", async () => {
      await setup();
      await commitOn(taskWorktree, "b.txt");
      const head = await git.run(["rev-parse", "HEAD"], taskWorktree);
      fakeTool("gh", ghSays("MERGED", head, "nope"));
      const run = await closeT1();
      await expectUntouched(run);
      expect(run.json).toMatchObject({ code: "gh" });
    });

    test("a close from inside the task worktree is refused, also with --force", async () => {
      await setup();
      for (const flags of [[], ["--force"]]) {
        const run = await tenbox(["close", "T-1", ...flags], taskWorktree);
        await expectUntouched(run);
        expect(run.json).toMatchObject({ code: "in-task-worktree" });
      }
    });

    test("a MERGED PR pulls the base and deletes the remote branch", async () => {
      await setup();
      const origin = await mergedOnGithub();
      await advanceOrigin(origin);
      const run = await closeT1();
      const mainHead = await git.run(["rev-parse", "HEAD"], project.mainDir);
      const originMain = await git.run(["rev-parse", "main"], origin);
      const heads = await remoteHeads(origin);
      expect(run.json).toMatchObject({
        ok: true,
        pull: { base: "main", state: "pulled" },
        remote_branch: { name: "feat/T-1", state: "deleted" },
      });
      expect(mainHead).toBe(originMain);
      expect(heads).not.toContain("feat/T-1");
    });

    test("a task with no local branch and a MERGED PR deletes the remote branch", async () => {
      await setup();
      const origin = await mergedOnGithub();
      await git.run(["worktree", "remove", "--force", taskWorktree], project.mainDir);
      await git.run(["branch", "-D", "feat/T-1"], project.mainDir);
      const run = await closeT1();
      const heads = await remoteHeads(origin);
      expect(run.json).toMatchObject({ ok: true, remote_branch: { state: "deleted" } });
      expect(heads).not.toContain("feat/T-1");
    });

    async function closedOnGithubWithoutLocalBranch(): Promise<string> {
      await commitOn(taskWorktree, "b.txt");
      const head = await git.run(["rev-parse", "HEAD"], taskWorktree);
      fakeTool("gh", ghSays("CLOSED", head));
      const origin = await addOrigin();
      await git.run(["worktree", "remove", "--force", taskWorktree], project.mainDir);
      await git.run(["branch", "-D", "feat/T-1"], project.mainDir);
      return origin;
    }

    test("a task with no local branch and an unmerged remote branch is refused", async () => {
      await setup();
      const origin = await closedOnGithubWithoutLocalBranch();
      const run = await closeT1();
      const heads = await remoteHeads(origin);
      expect([run.exitCode, run.json.ok]).toEqual([1, false]);
      expect(run.json).toMatchObject({ code: "unmerged" });
      expect(heads).toContain("feat/T-1");
    });

    test("--force on a task with no local branch deletes the unmerged remote branch", async () => {
      await setup();
      const origin = await closedOnGithubWithoutLocalBranch();
      const run = await closeT1("--force");
      const heads = await remoteHeads(origin);
      expect(run.json).toMatchObject({ ok: true, remote_branch: { state: "deleted" } });
      expect(heads).not.toContain("feat/T-1");
    });

    test("--force on a task with a local branch keeps the remote branch", async () => {
      await setup();
      await commitOn(taskWorktree, "b.txt");
      const origin = await addOrigin();
      const run = await closeT1("--force");
      const heads = await remoteHeads(origin);
      expect(run.json).toMatchObject({ ok: true, remote_branch: { state: "skipped" } });
      expect(heads).toContain("feat/T-1");
    });

    test("a remote branch that is already gone is skipped", async () => {
      await setup();
      const origin = await mergedOnGithub();
      await git.run(["branch", "-D", "feat/T-1"], origin);
      const run = await closeT1();
      expect([run.exitCode, run.json.ok]).toEqual([0, true]);
      expect(run.json).toMatchObject({ remote_branch: { state: "skipped" } });
    });

    test("a main checkout on another branch is not pulled", async () => {
      await setup();
      const origin = await mergedOnGithub();
      await advanceOrigin(origin);
      await git.run(["checkout", "-q", "-b", "other"], project.mainDir);
      const before = await git.run(["rev-parse", "HEAD"], project.mainDir);
      const run = await closeT1();
      const after = await git.run(["rev-parse", "HEAD"], project.mainDir);
      expect(run.json).toMatchObject({ pull: { state: "skipped" } });
      expect(after).toBe(before);
    });

    test("a pull that cannot fast-forward fails but the close goes on", async () => {
      await setup();
      const origin = await mergedOnGithub();
      await advanceOrigin(origin);
      await commitOn(project.mainDir, "local.txt");
      const run = await closeT1();
      const worktreeExists = await exists(taskWorktree);
      const branches = await branchList();
      expect([run.exitCode, run.json.ok]).toEqual([0, true]);
      expect(run.json).toMatchObject({ pull: { state: expect.stringMatching(/^failed: /) } });
      expect(worktreeExists).toBe(false);
      expect(branches).toBe("");
    });

    test("--force neither pulls nor deletes the remote branch", async () => {
      await setup();
      const origin = await mergedOnGithub();
      const forced = await closeT1("--force");
      const heads = await remoteHeads(origin);
      expect(forced.json).toMatchObject({
        pull: { state: "skipped" },
        remote_branch: { state: "skipped" },
      });
      expect(heads).toContain("feat/T-1");
    });
  });

  test("--force closes a dirty and an unmerged task", async () => {
    await setup();
    await commitOn(taskWorktree, "b.txt");
    await files.write(path.join(taskWorktree, "new.txt"), "new\n");
    const run = await closeT1("--force");
    const worktreeExists = await exists(taskWorktree);
    const branches = await branchList();
    expect([run.exitCode, run.json]).toMatchObject([0, { ok: true, forced: true }]);
    expect(worktreeExists).toBe(false);
    expect(branches).toBe("");
  });

  test("a folder that is not a git worktree any more does not fail the close, twice", async () => {
    await setup();
    await closeT1();
    await mkdir(path.join(taskWorktree, ".tenbox"), { recursive: true });
    for (const _ of [1, 2]) {
      const run = await closeT1();
      expect([run.exitCode, run.json.ok]).toEqual([0, true]);
      expect(run.json).toMatchObject({ worktree: { state: "skipped" } });
    }
  });

  test("close saves session.stopped for each session it stops, the worktree is gone then", async () => {
    await setup();
    const fake = await makeFakeClaude(project.root);
    const real = await files.realPath(taskWorktree);
    await fake.setSessions([
      { id: "plan", cwd: real, kind: "background", startedAt: 1, pid: 11 },
      { id: "build", cwd: real, kind: "background", startedAt: 2, pid: 12 },
    ]);
    await tenbox(["close", "T-1"], project.mainDir, fake.env);
    const stopped = project.tenport.events().filter((event) => event.type === "session.stopped");
    expect(stopped).toMatchObject([
      { task: "T-1", session: "plan", reason: "close" },
      { task: "T-1", session: "build", reason: "close" },
    ]);
    const worktreeExists = await exists(taskWorktree);
    expect(worktreeExists).toBe(false);
  });

  test("a second close skips every step", async () => {
    await setup();
    await closeT1();
    const run = await closeT1();
    expect([run.exitCode, run.json.ok]).toEqual([0, true]);
    expect(run.json).toMatchObject({
      session: { state: "skipped" },
      worktree: { state: "skipped" },
      branch: { state: "skipped" },
    });
    expect(run.err).toContain("Tenport refused task.closed, the task is closed already");
  });

  test("a close fails when Tenport refuses task.closed for another reason", async () => {
    await setup();
    project.tenport.answerNext(HTTP_SERVER_ERROR);
    const run = await closeT1();
    expect([run.exitCode, run.json.ok]).toEqual([1, false]);
    expect(run.json.error).toContain("/events: HTTP 500");
  });

  test("stops the task's background sessions; with none it is skipped", async () => {
    await setup();
    const fake = await makeFakeClaude(project.root);
    const real = await files.realPath(taskWorktree);
    await fake.setSessions([
      { id: "plan", cwd: real, kind: "background", startedAt: 1, pid: 11 },
      { id: "build", cwd: real, kind: "background", startedAt: 2, pid: 12 },
      { id: "shell", cwd: real, kind: "interactive", startedAt: 3, pid: 13 },
    ]);
    const run = await tenbox(["close", "T-1"], project.mainDir, fake.env);
    const calls = await fake.calls();
    expect(run.json).toMatchObject({ ok: true, session: { state: "stopped" } });
    expect(Object.keys(run.json).sort()).toEqual([
      "branch",
      "forced",
      "ok",
      "project",
      "pull",
      "remote_branch",
      "session",
      "task",
      "try_session",
      "worktree",
    ]);
    expect(calls.map((call) => call.args).filter((args) => args[0] === "stop")).toEqual([
      ["stop", "plan"],
      ["stop", "build"],
    ]);
    await fake.setSessions([]);
    await rm(kept, { recursive: true });
    await tenbox(["start", "T-1", "--no-claude"], project.mainDir);
    const again = await tenbox(["close", "T-1"], project.mainDir, fake.env);
    expect(again.json).toMatchObject({ ok: true, session: { state: "skipped" } });
  });

  test("removes the trust of the task worktree from the claude config and keeps the rest", async () => {
    await setup();
    const fake = await makeFakeClaude(project.root);
    const real = await files.realPath(taskWorktree);
    const configFile = path.join(project.root, "claude", ".claude.json");
    await files.writeJson(configFile, {
      theme: "dark",
      projects: { "/other": { seen: 1 }, [real]: { hasTrustDialogAccepted: true } },
    });
    await tenbox(["close", "T-1"], project.mainDir, fake.env);
    const config = await readJsonFile(configFile);
    expect(config).toEqual({ theme: "dark", projects: { "/other": { seen: 1 } } });
  });

  test("a session listed without a pid has no process any more and is not stopped", async () => {
    await setup();
    const fake = await makeFakeClaude(project.root);
    const real = await files.realPath(taskWorktree);
    await fake.setSessions([
      { id: "old-boot", cwd: real, kind: "background", startedAt: 1, state: "blocked" },
    ]);
    const run = await tenbox(["close", "T-1"], project.mainDir, fake.env);
    const calls = await fake.calls();
    expect(run.json).toMatchObject({ ok: true, session: { state: "skipped" } });
    expect(calls.map((call) => call.args[0])).toEqual(["agents", "agents"]);
  });

  test("without claude in PATH the session step is skipped", async () => {
    await setup();
    const bin = path.join(project.root, "bin");
    await files.mkdir(bin);
    await files.symlink(Bun.which("git") ?? "git", path.join(bin, "git"));
    const noClaude = await tenbox(["close", "T-1"], project.mainDir, { PATH: bin });
    expect(noClaude.json).toMatchObject({ ok: true, session: { state: "skipped" } });
  });

  test("a claude that fails gives session failed: <reason> and the close goes on", async () => {
    await setup();
    const fake = await makeFakeClaude(project.root);
    await fake.failWith("Workspace not trusted");
    const run = await tenbox(["close", "T-1"], project.mainDir, fake.env);
    const worktreeExists = await exists(taskWorktree);
    expect(run.json).toMatchObject({
      ok: true,
      session: { state: "failed: claude agents failed: Workspace not trusted" },
      worktree: { state: "removed" },
    });
    expect(worktreeExists).toBe(false);
  });

  test("a task without a task dir still closes and gets no task dir", async () => {
    await setup();
    await rm(kept, { recursive: true });
    const run = await closeT1();
    const worktreeExists = await exists(taskWorktree);
    const taskDirExists = await exists(kept);
    expect([run.exitCode, run.json.ok]).toEqual([0, true]);
    expect(worktreeExists).toBe(false);
    expect(taskDirExists).toBe(false);
  });

  test("a project without an id keeps its tenbox.yaml", async () => {
    await setup();
    const manifestFile = path.join(project.mainDir, "tenbox.yaml");
    await files.write(manifestFile, "project: demo\n");
    const run = await closeT1();
    const manifestText = await files.read(manifestFile);
    expect([run.exitCode, run.json.ok]).toEqual([0, true]);
    expect(manifestText).toBe("project: demo\n");
  });
});
