import { afterEach, expect, spyOn, test } from "bun:test";
import { rm } from "node:fs/promises";
import path from "node:path";
import { RUNS_ON, taskStarted } from "../../domain/events.ts";
import { taskId } from "../../domain/ids.ts";
import { taskDir } from "../../domain/taskDirs.ts";
import { events } from "../application/events.ts";
import { manifests } from "../application/manifests.ts";
import { files } from "../infra/files.ts";
import { git } from "../infra/git.ts";
import { type FakeClaude, makeFakeClaude } from "../test/cli.ts";
import { readJsonFile } from "../test/helpers.ts";
import { makeTempProject, type TempProject } from "../test/tempProject.ts";
import { foldedStartOf, TASK_TITLE } from "../test/tenport.ts";
import { type StartInput, startTask } from "./start.ts";

let project: TempProject;
let taskWorktree: string;
let startCwd: string;
const startPath = process.env.PATH;

const input = (extra: Partial<StartInput> = {}): StartInput => ({
  id: taskId("T-1"),
  base: undefined,
  claude: false,
  setup: true,
  force: false,
  ...extra,
});

async function setup(manifest: string, id = true): Promise<void> {
  project = await makeTempProject({ "tenbox.yaml": manifest });
  if (!id) {
    await files.write(path.join(project.mainDir, "tenbox.yaml"), manifest);
    await git.run(["commit", "-q", "-am", "no id"], project.mainDir);
  }
  taskWorktree = path.join(project.wtRoot, "demo", "T-1");
  project.tenport.setFoldedTask(foldedStartOf);
  startCwd = process.cwd();
  process.chdir(project.mainDir);
}

afterEach(async () => {
  process.env.PATH = startPath;
  process.chdir(startCwd);
  await project.remove();
});

test("creates the worktree, .tenbox, excludes and runs setup", async () => {
  await setup("project: demo\nsetup: echo ready > setup.txt\n");
  const r = await startTask(input());
  expect(r).toMatchObject({ created: true, worktree: taskWorktree, branch: "feat/T-1" });
  const exclude = await files.read(path.join(project.mainDir, ".git", "info", "exclude"));
  const setupOutput = await files.read(path.join(taskWorktree, "setup.txt"));
  for (const pattern of [".tenbox", ".claude/worktrees/"]) {
    expect((exclude ?? "").split("\n")).toContain(pattern);
  }
  expect(r.setup).toMatchObject({ state: "ran", command: "echo ready > setup.txt", exit_code: 0 });
  expect(setupOutput).toBe("ready\n");
  expect(r.agent.state).toBe("skipped");
});

test("writes task.started with the title and url of the task", async () => {
  await setup("project: demo\n");
  await startTask(input());
  expect(project.tenport.storedEvents[0]).toMatchObject({
    type: "task.started",
    title: TASK_TITLE,
    url: "https://github.com/enojen/demo/issues/T-1",
  });
});

test("a second start reads the base of the task from the task state of Tenport, not from its events", async () => {
  await setup("project: demo\n");
  await startTask(input({ setup: false }));
  project.tenport.requests().length = 0;

  await startTask(input({ setup: false }));

  const paths = project.tenport.requests().map((request) => request.path);
  expect(paths).toContain("/tasks/T-1/state");
  expect(paths).not.toContain("/tasks/T-1/events");
});

test("reuses an existing worktree", async () => {
  await setup("project: demo\nsetup: echo ready > setup.txt\n");
  await startTask(input({ setup: false }));
  const r = await startTask(input({ setup: false }));
  expect(r.created).toBe(false);
  expect(r.setup).toEqual({ state: "skipped", reason: "--no-setup" });
});

test("a task worktree path that is not a git worktree fails with not-worktree", async () => {
  await setup("project: demo\n");
  await files.write(path.join(taskWorktree, "file.txt"), "x\n");
  await expect(startTask(input({ setup: false }))).rejects.toMatchObject({
    code: "not-worktree",
  });
});

test("a second start through a symlinked worktree root reuses the worktree", async () => {
  await setup("project: demo\n");
  const link = path.join(project.root, "link");
  await files.symlink(project.wtRoot, link);
  process.env.TENBOX_WT_ROOT = link;
  const first = await startTask(input({ setup: false }));
  const second = await startTask(input({ setup: false }));
  expect([first.created, second.created]).toEqual([true, false]);
});

test("a failing setup is an error with the output tail", async () => {
  await setup("project: demo\nsetup: echo broken; exit 3\n");
  await expect(startTask(input())).rejects.toMatchObject({
    code: "setup",
    details: { output: expect.stringContaining("broken") },
  });
});

async function useFakeClaude(): Promise<FakeClaude> {
  const fake = await makeFakeClaude(project.root);
  process.env.PATH = fake.env.PATH;
  return fake;
}

test("starts claude --bg in the task worktree with the Tenbox plugin, the worker agent and the skill", async () => {
  await setup("project: demo\n");
  const fake = await useFakeClaude();
  const r = await startTask(input({ claude: true, setup: false }));
  const id = await manifests.ensureId(project.mainDir);
  const dir = taskDir(project.tenboxHome, id, taskId("T-1"));
  const real = await files.realPath(taskWorktree);
  const calls = await fake.calls();
  expect(r.agent).toEqual({ session: "tenbox-T-1", state: "started" });
  expect(calls.at(-1)?.cwd).toBe(real);
  expect(calls.at(-1)?.args).toEqual([
    "--bg",
    "--model",
    "sonnet",
    "--add-dir",
    dir,
    "--plugin-dir",
    path.resolve(import.meta.dir, "..", ".."),
    "--agent",
    "tenbox:worker",
    "--permission-mode",
    "auto",
    "-n",
    "tenbox-T-1",
    "--",
    "/tenbox:tenbox T-1",
  ]);
});

test("start marks the task worktree as trusted in the claude config and keeps its other keys", async () => {
  await setup("project: demo\n");
  await useFakeClaude();
  const configFile = path.join(project.root, "claude", ".claude.json");
  await files.writeJson(configFile, { theme: "dark", projects: { "/other": { seen: 1 } } });
  await startTask(input({ claude: true, setup: false }));
  const real = await files.realPath(taskWorktree);
  const config = await readJsonFile(configFile);
  expect(config).toEqual({
    theme: "dark",
    projects: { "/other": { seen: 1 }, [real]: { hasTrustDialogAccepted: true } },
  });
});

test("a background session in the task worktree is kept: exists, no second claude --bg", async () => {
  await setup("project: demo\n");
  await startTask(input({ setup: false }));
  const fake = await useFakeClaude();
  const real = await files.realPath(taskWorktree);
  await fake.setSessions([{ id: "bg1", cwd: real, kind: "background", startedAt: 1, pid: 11 }]);
  const r = await startTask(input({ claude: true, setup: false }));
  const calls = await fake.calls();
  expect(r.agent.state).toBe("exists");
  expect(calls.map((call) => call.args[0])).toEqual(["agents"]);
});

test("the manifest model goes to claude --model", async () => {
  await setup("project: demo\nmodel: opus\n");
  const fake = await useFakeClaude();
  await startTask(input({ claude: true, setup: false }));
  const calls = await fake.calls();
  expect(calls.at(-1)?.args.slice(0, 3)).toEqual(["--bg", "--model", "opus"]);
});

test("without claude in PATH the claude step is unavailable", async () => {
  await setup("project: demo\n");
  const gitOnly = path.join(project.root, "git-bin");
  await files.mkdir(gitOnly);
  await files.symlink(Bun.which("git") ?? "git", path.join(gitOnly, "git"));
  process.env.PATH = gitOnly;
  const r = await startTask(input({ claude: true, setup: false }));
  expect(r.agent.state).toBe("unavailable");
});

test("a claude --bg that fails, as on an untrusted workspace, fails start with its message", async () => {
  await setup("project: demo\n");
  const fake = await useFakeClaude();
  await fake.failWith("Workspace not trusted. Run `claude` once.");
  await expect(startTask(input({ claude: true, setup: false }))).rejects.toMatchObject({
    code: "claude",
    message: expect.stringContaining("Workspace not trusted"),
  });
});

async function startCapturingStderr(extra: Partial<StartInput> = {}): Promise<string> {
  let captured = "";
  const spy = spyOn(process.stderr, "write").mockImplementation((chunk: string | Uint8Array) => {
    captured += String(chunk);
    return true;
  });
  try {
    await startTask(input({ setup: false, ...extra }));
  } finally {
    spy.mockRestore();
  }
  return captured;
}

const NOT_COMMITTED = "commit tenbox.yaml on main";

test("a tenbox.yaml without an id gets one, start stops, and works after the commit", async () => {
  const before = "# keep me\nproject: demo\n";
  await setup(before, false);
  const yamlPath = path.join(project.mainDir, "tenbox.yaml");
  await expect(startTask(input({ setup: false }))).rejects.toMatchObject({
    code: "manifest-not-committed",
    message: expect.stringContaining(NOT_COMMITTED),
  });
  const written = await files.read(yamlPath);
  const created = await files.isDir(taskWorktree);
  expect(written).toMatch(/^# keep me\nproject: demo\nid: "[a-z0-9]{6}"\n$/);
  expect(created).toBe(false);
  await git.run(["commit", "-q", "-am", "id"], project.mainDir);
  const second = await startCapturingStderr({ id: taskId("T-2") });
  const after = await files.read(yamlPath);
  expect(after).toBe(written);
  expect(second).not.toContain("commit tenbox.yaml");
});

test("an untracked tenbox.yaml stops start before the worktree", async () => {
  await setup("project: demo\nid: k7f3qa\n");
  await git.run(["rm", "-q", "--cached", "tenbox.yaml"], project.mainDir);
  await git.run(["commit", "-q", "-m", "untrack"], project.mainDir);
  await expect(startTask(input({ setup: false }))).rejects.toMatchObject({
    code: "manifest-not-committed",
    message: expect.stringContaining(NOT_COMMITTED),
  });
  const created = await files.isDir(taskWorktree);
  expect(created).toBe(false);
});

test("a modified tenbox.yaml stops start before the worktree", async () => {
  await setup("project: demo\nid: k7f3qa\n");
  await files.write(
    path.join(project.mainDir, "tenbox.yaml"),
    "project: demo\nid: k7f3qa\nbase: main\n",
  );
  await expect(startTask(input({ setup: false }))).rejects.toMatchObject({
    code: "manifest-not-committed",
    message: expect.stringContaining(NOT_COMMITTED),
  });
  const created = await files.isDir(taskWorktree);
  expect(created).toBe(false);
});

test("start keeps a tenbox.yaml that already has an id", async () => {
  const before = "project: demo\nid: k7f3qa\n";
  await setup(before);
  const stderr = await startCapturingStderr();
  const text = await files.read(path.join(project.mainDir, "tenbox.yaml"));
  expect(text).toBe(before);
  expect(stderr).not.toContain("commit tenbox.yaml");
});

const PROJECT_ID = "k7f3qa";
const ID_MANIFEST = `project: demo\nid: ${PROJECT_ID}\n`;
const taskDirPath = (): string => path.join(project.tenboxHome, PROJECT_ID, "T-1");
const linkPath = (): string => path.join(taskWorktree, ".tenbox");

test("the task dir starts empty, and the project folder holds only the task dir", async () => {
  await setup(ID_MANIFEST);
  await startTask(input({ setup: false }));
  const inTaskDir = await files.list(taskDirPath());
  const inProjectHome = await files.list(path.join(project.tenboxHome, PROJECT_ID));
  const logged = project.tenport.storedEvents;
  expect([inTaskDir, inProjectHome]).toEqual([[], ["T-1"]]);
  expect(logged).toEqual([
    expect.objectContaining({
      type: "task.started",
      task: "T-1",
      branch: "feat/T-1",
      base: "main",
    }),
  ]);
});

test("the worktree .tenbox is an absolute link to the task dir and git status stays clean", async () => {
  await setup(ID_MANIFEST);
  await startTask(input({ setup: false }));
  await files.write(path.join(linkPath(), "notes.md"), "notes");
  const target = await files.readLink(linkPath());
  const written = await files.read(path.join(taskDirPath(), "notes.md"));
  const status = await git.run(["status", "--porcelain"], taskWorktree);
  expect(target).toBe(taskDirPath());
  expect(written).toBe("notes");
  expect(status).toBe("");
});

test("a second start keeps the link and a file in the task dir", async () => {
  await setup(ID_MANIFEST);
  await startTask(input({ setup: false }));
  await files.write(path.join(taskDirPath(), "override.yaml"), "{}");
  await startTask(input({ setup: false }));
  const target = await files.readLink(linkPath());
  const kept = await files.read(path.join(taskDirPath(), "override.yaml"));
  expect([target, kept]).toEqual([taskDirPath(), "{}"]);
});

test("a link whose task dir is gone gets the task dir back", async () => {
  await setup(ID_MANIFEST);
  await startTask(input({ setup: false }));
  await rm(taskDirPath(), { recursive: true, force: true });
  await startTask(input({ setup: false }));
  const isDir = await files.isDir(taskDirPath());
  expect(isDir).toBe(true);
});

test("a real .tenbox directory is kept and not replaced by a link", async () => {
  await setup(ID_MANIFEST);
  await startTask(input({ setup: false }));
  await rm(linkPath(), { recursive: true, force: true });
  await files.write(path.join(linkPath(), "notes.md"), "old");
  await startTask(input({ setup: false }));
  const target = await files.readLink(linkPath());
  const notes = await files.read(path.join(linkPath(), "notes.md"));
  expect([target, notes]).toEqual([null, "old"]);
});

async function addMovedOrigin(): Promise<string> {
  const origin = await project.addOrigin();
  const other = path.join(project.root, "other");
  await git.run(["clone", "-q", origin, other], project.root);
  await git.run(["commit", "-q", "--allow-empty", "-m", "ahead"], other);
  await git.run(["push", "-q", "origin", "main"], other);
  return git.run(["rev-parse", "HEAD"], other);
}

test("a main checkout on another branch starts the worktree at the moved origin base", async () => {
  await setup("project: demo\n");
  const remoteHead = await addMovedOrigin();
  await git.run(["switch", "-q", "-c", "other"], project.mainDir);
  await startTask(input({ setup: false }));
  const worktreeHead = await git.run(["rev-parse", "HEAD"], taskWorktree);
  const mainBranch = await git.run(["rev-parse", "main"], project.mainDir);
  expect(worktreeHead).toBe(remoteHead);
  expect(mainBranch).toBe(remoteHead);
});

test("a checked-out base fast-forwards the main checkout and the worktree", async () => {
  await setup("project: demo\n");
  const remoteHead = await addMovedOrigin();
  await startTask(input({ setup: false }));
  const worktreeHead = await git.run(["rev-parse", "HEAD"], taskWorktree);
  const mainHead = await git.run(["rev-parse", "HEAD"], project.mainDir);
  expect(worktreeHead).toBe(remoteHead);
  expect(mainHead).toBe(remoteHead);
});

test("a failed fetch of the base keeps the local base and goes on", async () => {
  await setup("project: demo\n");
  const origin = path.join(project.root, "empty.git");
  await git.run(["init", "-q", "--bare", origin], project.root);
  await git.run(["remote", "add", "origin", origin], project.mainDir);
  const localHead = await git.run(["rev-parse", "HEAD"], project.mainDir);
  const logged = spyOn(process.stderr, "write");
  try {
    await startTask(input({ setup: false }));
    const lines = logged.mock.calls.map((call) => String(call[0]));
    expect(lines.filter((line) => line.includes("git fetch origin main failed"))).toHaveLength(1);
  } finally {
    logged.mockRestore();
  }
  const worktreeHead = await git.run(["rev-parse", "HEAD"], taskWorktree);
  expect(worktreeHead).toBe(localHead);
});

async function addOriginWithTaskBranch(): Promise<void> {
  await project.addOrigin();
  await git.run(["push", "-q", "origin", "main:feat/T-1"], project.mainDir);
}

test("a task branch on origin stops the start with task-in-progress and names the branch", async () => {
  await setup("project: demo\n");
  await addOriginWithTaskBranch();
  const start = startTask(input({ setup: false }));
  await expect(start).rejects.toMatchObject({
    code: "task-in-progress",
    message: expect.stringContaining("feat/T-1"),
  });
  await expect(start).rejects.toHaveProperty("details", { branch: "feat/T-1" });
  const made = await files.isDir(taskWorktree);
  expect(made).toBe(false);
});

async function pushTaskBranchWithCommit(): Promise<string> {
  await project.addOrigin();
  const other = path.join(project.root, "other");
  await git.run(["clone", "-q", path.join(project.root, "origin.git"), other], project.root);
  await git.run(["checkout", "-q", "-b", "feat/T-1"], other);
  await files.write(path.join(other, "work.txt"), "work\n");
  await git.run(["add", "-A"], other);
  await git.run(["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "work"], other);
  await git.run(["push", "-q", "origin", "feat/T-1"], other);
  return await git.run(["rev-parse", "HEAD"], other);
}

test("a cluster task whose branch is on origin starts its worktree from that branch and writes no second task.started", async () => {
  await setup("project: demo\n");
  const projectId = await manifests.ensureId(project.mainDir);
  await events.save(
    taskStarted({
      project: projectId,
      task: taskId("T-1"),
      branch: "feat/T-1",
      base: "main",
      runs_on: RUNS_ON.cluster,
    }),
  );
  const pushed = await pushTaskBranchWithCommit();
  const r = await startTask(input({ setup: false }));
  const head = await git.run(["rev-parse", "HEAD"], taskWorktree);
  const work = await files.read(path.join(taskWorktree, "work.txt"));
  const logged = project.tenport.storedEvents;
  const started = logged.filter((event) => event.type === "task.started");
  expect(r.created).toBe(true);
  expect(head).toBe(pushed);
  expect(work).toBe("work\n");
  expect(started).toHaveLength(1);
});

test("a cluster task whose branch is not on origin starts a new branch from the base and writes no second task.started", async () => {
  await setup("project: demo\n");
  await project.addOrigin();
  const projectId = await manifests.ensureId(project.mainDir);
  await events.save(
    taskStarted({
      project: projectId,
      task: taskId("T-1"),
      branch: "feat/T-1",
      base: "main",
      runs_on: RUNS_ON.cluster,
    }),
  );
  const r = await startTask(input({ setup: false }));
  const logged = project.tenport.storedEvents;
  const started = logged.filter((event) => event.type === "task.started");
  expect(r.created).toBe(true);
  expect(started).toMatchObject([{ runs_on: RUNS_ON.cluster }]);
});

test("--force starts a task whose branch is on origin", async () => {
  await setup("project: demo\n");
  await addOriginWithTaskBranch();
  const r = await startTask(input({ setup: false, force: true }));
  expect(r.created).toBe(true);
});

test("a second start that reuses the task worktree does not look at origin", async () => {
  await setup("project: demo\n");
  await startTask(input({ setup: false }));
  await addOriginWithTaskBranch();
  const r = await startTask(input({ setup: false }));
  expect(r.created).toBe(false);
});

test("an origin that cannot be reached is one stderr line and the start goes on", async () => {
  await setup("project: demo\n");
  const gone = path.join(project.root, "gone.git");
  await git.run(["remote", "add", "origin", gone], project.mainDir);
  const logged = spyOn(process.stderr, "write");
  try {
    const r = await startTask(input({ setup: false }));
    expect(r.created).toBe(true);
    const lines = logged.mock.calls.map((call) => String(call[0]));
    expect(
      lines.filter((line) => line.includes("git ls-remote origin feat/T-1 failed")),
    ).toHaveLength(1);
  } finally {
    logged.mockRestore();
  }
});

function putLaneOrder(waitedState: string): void {
  const task = (id: string, after: { project: string; task: string }[], state: string) => ({
    project: PROJECT_ID,
    project_name: "demo",
    task: id,
    state,
    progress: state === "started" ? "working" : state,
    after,
    title: null,
    url: null,
  });
  project.tenport.lanes.lanes.push({
    organization: "o-k3x9qa",
    id: "thin-tenbox",
    handoff: null,
    projects: [],
    goal: "g",
    opened_at: "2026-12-08T09:00:00Z",
    decisions: [],
    phases: [
      {
        phase: 1,
        name: "p",
        done_when: "d",
        state: "started",
        evidence: null,
        tasks: [
          task("T-0", [], waitedState),
          task("T-1", [{ project: PROJECT_ID, task: "T-0" }], "not_started"),
        ],
      },
    ],
  });
}

test("a task that waits for a task that is not closed is refused, and no worktree is made", async () => {
  await setup(ID_MANIFEST);
  putLaneOrder("started");
  await expect(startTask(input())).rejects.toMatchObject({
    code: "task-waiting",
    message: "task T-1 waits for demo/T-0, which is not closed",
  });
  const made = await files.isDir(taskWorktree);
  expect(made).toBe(false);
  expect(project.tenport.storedEvents).toEqual([]);
});

test("--force starts a task that waits", async () => {
  await setup(ID_MANIFEST);
  putLaneOrder("started");
  const r = await startTask(input({ force: true }));
  expect(r).toMatchObject({ created: true, worktree: taskWorktree });
});

test("a task whose waited task is closed starts", async () => {
  await setup(ID_MANIFEST);
  putLaneOrder("closed");
  const r = await startTask(input());
  expect(r).toMatchObject({ created: true });
});
