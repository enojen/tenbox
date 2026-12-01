import { afterEach, beforeEach, expect, test } from "bun:test";
import { appendFile, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { taskId } from "../../domain/ids.ts";
import { files } from "../infra/files.ts";
import { GH_STATE, type GhPrState } from "../infra/gh.ts";
import { git } from "../infra/git.ts";
import { tenbox } from "../test/cli.ts";
import { type FakeAnswer, type FakeTool, fakeTool } from "../test/fakeTools.ts";
import { makeTempProject, type TempProject } from "../test/tempProject.ts";
import { openPr } from "./pr.ts";

let project: TempProject;
let origin: string;
let taskWorktree: string;

beforeEach(async () => {
  project = await makeTempProject({ "tenbox.yaml": "project: demo\n", "a.txt": "a\n" });
  origin = await mkdtemp(path.join(os.tmpdir(), "tenbox-origin-"));
  await git.run(["init", "-q", "--bare", origin], project.mainDir);
  await git.run(["remote", "add", "origin", origin], project.mainDir);
  await tenbox(["start", "T-1", "--title", "x", "--no-claude"], project.mainDir);
  taskWorktree = path.join(project.wtRoot, "demo", "T-1");
});

afterEach(async () => {
  await rm(origin, { recursive: true, force: true });
  await project.remove();
});

const originBranches = () => git.run(["branch", "--list"], origin);

test("a dirty worktree is refused and nothing is pushed", async () => {
  await files.write(path.join(taskWorktree, "new.txt"), "x\n");
  const run = await tenbox(["pr", "T-1", "--force"], project.mainDir);
  const branches = await originBranches();
  expect([run.code, run.json.ok, run.json.code]).toEqual([1, false, "dirty"]);
  expect(branches).toBe("");
});

test("a branch with no commits ahead of main is refused and nothing is pushed", async () => {
  const gh = await installGh();
  const run = await tenbox(["pr", "T-1", "--force"], project.mainDir, gh.env);
  const branches = await originBranches();
  expect([run.code, run.json.ok, run.json.code]).toEqual([1, false, "no-commits"]);
  expect(branches).toBe("");
});

/** A PR as the fake `gh` keeps it in `prs.json`. */
interface FakePr {
  number: number;
  url: string;
  isDraft: boolean;
  state: string;
  headRefName: string;
  title: string;
  body: string;
}

const flagOf = (args: string[], name: string): string => args[args.indexOf(name) + 1] ?? "";

/** The fake `gh` of these tests: it logs its calls and keeps the PRs it creates in `prs.json`. */
function prGh(dir: string): FakeTool {
  const db = path.join(dir, "prs.json");
  return async (args) => {
    await appendFile(path.join(dir, "calls.log"), `${JSON.stringify(args)}\n`);
    const [group, action] = args;
    if (group === "pr" && action === "checks") return prChecks(dir);
    const text = await files.read(db);
    const prs: FakePr[] = JSON.parse(text ?? "[]");
    if (group === "pr" && action === "list") return { stdout: `${listPrs(prs, args)}\n` };
    if (group === "pr" && action === "create") prs.push(newPr(prs.length + 1, args));
    if (group === "api" && args.includes("PATCH")) patchPr(prs, args);
    await files.write(db, JSON.stringify(prs));
    return {};
  };
}

function newPr(number: number, args: string[]): FakePr {
  return {
    number,
    url: `https://example.com/pull/${number}`,
    isDraft: args.includes("--draft"),
    state: "OPEN",
    headRefName: flagOf(args, "--head"),
    title: flagOf(args, "--title"),
    body: flagOf(args, "--body"),
  };
}

function listPrs(prs: FakePr[], args: string[]): string {
  const head = args.includes("--head") ? flagOf(args, "--head") : null;
  const open = flagOf(args, "--state") === "open";
  const found = prs.filter(
    (p) => (!head || p.headRefName === head) && (!open || p.state === "OPEN"),
  );
  return JSON.stringify(found);
}

/** `gh api -X PATCH .../pulls/<n> -f title=... -f body=...`. */
function patchPr(prs: FakePr[], args: string[]): void {
  const pr = prs.find((p) => args.some((a) => a.endsWith(`/pulls/${p.number}`)));
  if (pr === undefined) return;
  for (const a of args) {
    if (a.startsWith("title=")) pr.title = a.slice("title=".length);
    if (a.startsWith("body=")) pr.body = a.slice("body=".length);
  }
}

/** The next output of `checks.seq` (the last one stays), else `checks.out` with `checks.code`. */
async function prChecks(dir: string): Promise<FakeAnswer> {
  const seq = await files.read(path.join(dir, "checks.seq"));
  if (seq !== null) {
    const list: string[] = JSON.parse(seq);
    const next = list.length > 1 ? list.shift() : list[0];
    await files.write(path.join(dir, "checks.seq"), JSON.stringify(list));
    return { stdout: next ?? "" };
  }
  const out = await files.read(path.join(dir, "checks.out"));
  const code = await files.read(path.join(dir, "checks.code"));
  return { stdout: out ?? "", code: Number(code ?? 0) };
}

async function installGh() {
  const state = path.join(project.root, "gh-state");
  await files.write(path.join(state, ".keep"), "");
  fakeTool("gh", prGh(state));
  const db = path.join(state, "prs.json");
  const read = async (): Promise<Record<string, unknown>[]> => {
    const text = await files.read(db);
    return JSON.parse(text ?? "[]");
  };
  return {
    env: {},
    prs: read,
    setChecks: async (out: string, code: number) => {
      await files.write(path.join(state, "checks.out"), out);
      await files.write(path.join(state, "checks.code"), String(code));
    },
    setCheckSequence: async (outputs: string[]) => {
      await files.write(path.join(state, "checks.seq"), JSON.stringify(outputs));
    },
    calls: async () => {
      const log = await files.read(path.join(state, "calls.log"));
      return log ?? "";
    },
    setState: async (branch: string, next: GhPrState) => {
      const prs = await read();
      for (const pr of prs) if (pr.headRefName === branch) pr.state = next;
      await files.write(db, JSON.stringify(prs));
    },
  };
}

async function commit(dir: string, name: string): Promise<void> {
  await files.write(path.join(dir, name), `${name}\n`);
  await git.run(["add", name], dir);
  await git.run(["commit", "-q", "-m", name], dir);
}

const PR_ONE = { number: 1, url: "https://example.com/pull/1", draft: true };

test("the PR title comes from task.json, not task.md", async () => {
  const dir = path.join(taskWorktree, ".tenbox");
  const taskText = await files.read(path.join(dir, "task.json"));
  const taskJson = JSON.parse(taskText ?? "null");
  await files.write(path.join(dir, "task.json"), JSON.stringify({ ...taskJson, title: "y" }));
  await commit(taskWorktree, "b.txt");
  const gh = await installGh();
  const run = await tenbox(["pr", "T-1", "--force"], project.mainDir, gh.env);
  const [pr] = await gh.prs();
  expect([run.code, run.json.ok]).toEqual([0, true]);
  expect(pr?.title).toBe("T-1 · y");
});

test("a task opens one draft PR of its branch; with no check run the body is empty", async () => {
  await commit(taskWorktree, "b.txt");
  const gh = await installGh();
  const run = await tenbox(["pr", "T-1", "--force"], project.mainDir, gh.env);
  const prs = await gh.prs();
  const pushed = await originBranches();
  expect(prs).toHaveLength(1);
  expect([prs[0]?.headRefName, prs[0]?.isDraft, prs[0]?.body]).toEqual(["feat/T-1", true, ""]);
  expect(run.json).toEqual({
    ok: true,
    task: "T-1",
    branch: "feat/T-1",
    state: "created",
    pr: PR_ONE,
  });
  expect(pushed.includes("feat/T-1")).toBe(true);
});

test("a second run updates the PR and opens no second one", async () => {
  await commit(taskWorktree, "b.txt");
  const gh = await installGh();
  await tenbox(["pr", "T-1", "--force"], project.mainDir, gh.env);
  await commit(taskWorktree, "c.txt");
  const second = await tenbox(["pr", "T-1", "--force"], project.mainDir, gh.env);
  const prs = await gh.prs();
  const pushed = await git.run(["log", "--format=%s", "-1", "feat/T-1"], origin);
  expect([second.code, second.json.state, second.json.pr]).toEqual([0, "updated", PR_ONE]);
  expect(prs).toHaveLength(1);
  expect(pushed).toBe("c.txt");
});

test("gh pr list output that does not fit is a gh error that names the field, and nothing is created", async () => {
  await commit(taskWorktree, "b.txt");
  const gh = await installGh();
  const db = path.join(project.root, "gh-state", "prs.json");
  const broken = { number: 3, url: "https://example.com/pull/3", state: GH_STATE.open };
  await files.write(db, JSON.stringify([{ ...broken, headRefName: "feat/T-1", body: "" }]));
  const run = await tenbox(["pr", "T-1", "--force"], project.mainDir, gh.env);
  const prs = await gh.prs();
  expect([run.code, run.json.code, prs.length]).toEqual([1, "gh", 1]);
  expect(run.json.error).toStartWith("gh pr list failed: output does not fit: 0.isDraft: ");
});

test("an open PR that tenbox did not create is found by its branch and updated", async () => {
  await commit(taskWorktree, "b.txt");
  const gh = await installGh();
  const db = path.join(project.root, "gh-state", "prs.json");
  const old = { number: 3, url: "https://example.com/pull/3", isDraft: true, state: GH_STATE.open };
  await files.write(
    db,
    JSON.stringify([{ ...old, headRefName: "feat/T-1", title: "o", body: "" }]),
  );
  const run = await tenbox(["pr", "T-1", "--force"], project.mainDir, gh.env);
  const prs = await gh.prs();
  expect([run.json.state, prs.length, prs[0]?.title]).toEqual(["updated", 1, "T-1 · x"]);
  expect(run.json.pr).toEqual({ number: 3, url: "https://example.com/pull/3", draft: true });
});

/** Squash merges the task branch on origin: one commit with its file on main. */
async function squashMerge(name: string): Promise<void> {
  await git.run(["push", "-q", "origin", "main"], project.mainDir);
  await commit(project.mainDir, name);
  await git.run(["push", "-q", "origin", "main"], project.mainDir);
}

test("a squash merged PR gives merged, also when the base holds its changes, and pushes nothing", async () => {
  await commit(taskWorktree, "b.txt");
  const gh = await installGh();
  await tenbox(["pr", "T-1", "--force"], project.mainDir, gh.env);
  await squashMerge("b.txt");
  await gh.setState("feat/T-1", GH_STATE.merged);
  const before = await git.run(["rev-parse", "feat/T-1"], origin);
  const run = await tenbox(["pr", "T-1", "--force"], project.mainDir, gh.env);
  const after = await git.run(["rev-parse", "feat/T-1"], origin);
  const prs = await gh.prs();
  expect(run.json).toEqual({
    ok: true,
    task: "T-1",
    branch: "feat/T-1",
    state: "merged",
    pr: PR_ONE,
  });
  expect([run.code, prs.length, after]).toEqual([0, 1, before]);
});

/** Main moves on origin with its own change of `a.txt`. */
async function moveMain(text: string): Promise<void> {
  await files.write(path.join(project.mainDir, "a.txt"), text);
  await git.run(["commit", "-q", "-am", "main moves"], project.mainDir);
  await git.run(["push", "-q", "origin", "main"], project.mainDir);
}

test("an open PR whose branch conflicts with the moved base gives conflict with the files", async () => {
  await files.write(path.join(taskWorktree, "a.txt"), "task\n");
  await git.run(["commit", "-q", "-am", "task edit"], taskWorktree);
  const gh = await installGh();
  await tenbox(["pr", "T-1", "--force"], project.mainDir, gh.env);
  await moveMain("main\n");
  await commit(taskWorktree, "b.txt");
  const run = await tenbox(["pr", "T-1", "--force"], project.mainDir, gh.env);
  const pushed = await git.run(["log", "--format=%s", "-1", "feat/T-1"], origin);
  expect(run.code).toBe(0);
  expect(run.json).toEqual({
    ok: true,
    task: "T-1",
    branch: "feat/T-1",
    state: "conflict",
    pr: PR_ONE,
    files: ["a.txt"],
  });
  expect(pushed).toBe("task edit");
});

test("a branch with no PR yet that conflicts with the moved base gives conflict with pr null and pushes nothing", async () => {
  await files.write(path.join(taskWorktree, "a.txt"), "task\n");
  await git.run(["commit", "-q", "-am", "task edit"], taskWorktree);
  await git.run(["push", "-q", "origin", "main"], project.mainDir);
  await moveMain("main\n");
  const gh = await installGh();
  const run = await tenbox(["pr", "T-1", "--force"], project.mainDir, gh.env);
  const pushed = await originBranches();
  const prs = await gh.prs();
  expect([run.code, run.json.state, run.json.pr, run.json.files]).toEqual([
    0,
    "conflict",
    null,
    ["a.txt"],
  ]);
  expect(pushed.includes("feat/T-1")).toBe(false);
  expect(prs).toEqual([]);
});

test("a branch that merges cleanly into the moved base is updated", async () => {
  await commit(taskWorktree, "b.txt");
  const gh = await installGh();
  await tenbox(["pr", "T-1", "--force"], project.mainDir, gh.env);
  await moveMain("main\n");
  const run = await tenbox(["pr", "T-1", "--force"], project.mainDir, gh.env);
  expect([run.code, run.json.state]).toEqual([0, "updated"]);
});

test("tenbox pr never merges a PR", async () => {
  await commit(taskWorktree, "b.txt");
  const gh = await installGh();
  await tenbox(["pr", "T-1", "--force"], project.mainDir, gh.env);
  await tenbox(["pr", "T-1", "--force", "--ready"], project.mainDir, gh.env);
  await squashMerge("b.txt");
  await gh.setState("feat/T-1", GH_STATE.merged);
  await tenbox(["pr", "T-1", "--force"], project.mainDir, gh.env);
  const log = await gh.calls();
  expect(log).toContain('"create"');
  expect(log.includes('"merge"')).toBe(false);
});

/** Runs `tenbox check` with one passing check, so the task has a checks.json. */
async function runChecks() {
  const override = path.join(taskWorktree, ".tenbox", "override.yaml");
  await files.write(override, "checks:\n  ok: 'true'\n");
  const run = await tenbox(["check", "T-1"], project.mainDir);
  expect(run.json.ok).toBe(true);
  return run;
}

test("--ready marks the open draft PR ready, with the checks at HEAD and no --force", async () => {
  await commit(taskWorktree, "b.txt");
  await runChecks();
  const gh = await installGh();
  const created = await tenbox(["pr", "T-1"], project.mainDir, gh.env);
  const ready = await tenbox(["pr", "T-1", "--ready"], project.mainDir, gh.env);
  const calls = await gh.calls();
  expect(created.json.pr).toEqual(PR_ONE);
  expect([ready.code, ready.json.code, ready.json.state]).toEqual([0, undefined, "updated"]);
  expect(ready.json.pr).toEqual({ ...PR_ONE, draft: false });
  expect(calls).toContain('["pr","ready","1"]');
});

test("--ready on the first run creates a PR that is not a draft", async () => {
  await commit(taskWorktree, "b.txt");
  const gh = await installGh();
  const run = await tenbox(["pr", "T-1", "--force", "--ready"], project.mainDir, gh.env);
  expect([run.json.state, run.json.pr]).toEqual(["created", { ...PR_ONE, draft: false }]);
});

test("a commit after the last tenbox check is refused with checks-stale and nothing is pushed", async () => {
  await commit(taskWorktree, "b.txt");
  await runChecks();
  await commit(taskWorktree, "c.txt");
  const gh = await installGh();
  const run = await tenbox(["pr", "T-1"], project.mainDir, gh.env);
  const branches = await originBranches();
  expect([run.code, run.json.ok, run.json.code]).toEqual([1, false, "checks-stale"]);
  expect(String(run.json.error)).toContain("tenbox check T-1");
  expect(branches).toBe("");
});

/** A fast check that passes and a full check that fails only on the task branch, or passes. */
async function runBothTiers(fullFails: boolean): Promise<void> {
  const override = path.join(taskWorktree, ".tenbox", "override.yaml");
  const e2e = fullFails ? "test -f b.txt || exit 0; echo ' FAIL  e2e boom'; exit 1" : "true";
  await files.write(override, `checks:\n  fast:\n    ok: 'true'\n  full:\n    e2e: "${e2e}"\n`);
  const fastRun = await tenbox(["check", "T-1"], project.mainDir);
  const fullRun = await tenbox(["check", "T-1", "--tier", "full"], project.mainDir);
  expect([fastRun.json.ok, fullRun.json.ok]).toEqual([true, !fullFails]);
}

test("a failed full tier is in the PR body with its new failures", async () => {
  await commit(taskWorktree, "b.txt");
  await runBothTiers(true);
  const gh = await installGh();
  await tenbox(["pr", "T-1"], project.mainDir, gh.env);
  const [pr] = await gh.prs();
  expect(String(pr?.body)).toBe(
    "## Checks\n\n### fast tier\n\nall 1 check(s) pass with no new failures\n\n### full tier\n\ne2e: 1 new failure(s)\n  FAIL  e2e boom",
  );
});

test("a PR with both tiers green says so for each tier", async () => {
  await commit(taskWorktree, "b.txt");
  await runBothTiers(false);
  const gh = await installGh();
  await tenbox(["pr", "T-1"], project.mainDir, gh.env);
  const [pr] = await gh.prs();
  const pass = "all 1 check(s) pass with no new failures";
  expect(String(pr?.body)).toBe(
    `## Checks\n\n### fast tier\n\n${pass}\n\n### full tier\n\n${pass}`,
  );
});

test("--force pushes a stale branch and creates the PR", async () => {
  await commit(taskWorktree, "b.txt");
  await runChecks();
  await commit(taskWorktree, "c.txt");
  const gh = await installGh();
  const run = await tenbox(["pr", "T-1", "--force"], project.mainDir, gh.env);
  const pushed = await git.run(["log", "--format=%s", "-1", "feat/T-1"], origin);
  expect([run.code, run.json.state, pushed]).toEqual([0, "created", "c.txt"]);
});

test("after tenbox check at HEAD the PR is created without --force", async () => {
  await commit(taskWorktree, "b.txt");
  await runChecks();
  const gh = await installGh();
  const run = await tenbox(["pr", "T-1"], project.mainDir, gh.env);
  expect([run.code, run.json.state]).toEqual([0, "created"]);
});

test("a task with no checks.json is refused with checks-stale", async () => {
  await commit(taskWorktree, "b.txt");
  const gh = await installGh();
  const run = await tenbox(["pr", "T-1"], project.mainDir, gh.env);
  expect([run.code, run.json.code]).toEqual([1, "checks-stale"]);
});

const CiDetailsSchema = z.object({ ci: z.object({ state: z.string() }) });

test("--wait puts the CI checks on the result of the pushed PR", async () => {
  await commit(taskWorktree, "b.txt");
  const gh = await installGh();
  await gh.setChecks("lint\tpass\t1m\thttps://x/1\nunit\tpass\t2m\thttps://x/2\n", 0);
  const run = await tenbox(["pr", "T-1", "--force", "--wait"], project.mainDir, gh.env);
  expect([run.code, run.json.ok, run.json.state]).toEqual([0, true, "created"]);
  expect(run.json.ci).toEqual({
    state: "pass",
    checks: [
      { name: "lint", state: "pass", time: "1m", url: "https://x/1" },
      { name: "unit", state: "pass", time: "2m", url: "https://x/2" },
    ],
  });
});

test("--wait with a failed check exits 1 with ci-failed and the pr result in details", async () => {
  await commit(taskWorktree, "b.txt");
  const gh = await installGh();
  await gh.setChecks("unit\tfail\t2m\thttps://x/2\n", 1);
  const run = await tenbox(["pr", "T-1", "--force", "--wait"], project.mainDir, gh.env);
  const details = CiDetailsSchema.parse(run.json.details);
  expect([run.code, run.json.ok, run.json.code]).toEqual([1, false, "ci-failed"]);
  expect(details.ci.state).toBe("fail");
  expect(run.json.details).toMatchObject({ task: "T-1", state: "created", pr: PR_ONE });
});

test("without --wait the result has no ci key and gh pr checks is never called", async () => {
  await commit(taskWorktree, "b.txt");
  const gh = await installGh();
  const run = await tenbox(["pr", "T-1", "--force"], project.mainDir, gh.env);
  const calls = await gh.calls();
  expect(run.json.state).toBe("created");
  expect(Object.keys(run.json)).not.toContain("ci");
  expect(calls.includes('"checks"')).toBe(false);
});

const ONE_MINUTE_MS = 60_000;
const HALF_HOUR_MS = 30 * ONE_MINUTE_MS;

interface WaitOutcome {
  result: Awaited<ReturnType<typeof openPr>> | null;
  caught: unknown;
}

/** Runs `tenbox pr --wait` in this process on a clock that only `Bun.sleep` moves. */
async function waitOnFakeClock(env: Record<string, string>) {
  const realNow = Date.now;
  const realSleep = Bun.sleep;
  const realCwd = process.cwd();
  const savedEnv = { PATH: process.env.PATH, GH_FAKE: process.env.GH_FAKE };
  let now = realNow();
  let slept = 0;
  Date.now = () => now;
  const fakeSleep: typeof Bun.sleep = async (ms) => {
    const step = Number(ms);
    now += step;
    slept += step;
  };
  Bun.sleep = fakeSleep;
  Object.assign(process.env, env);
  process.chdir(project.mainDir);
  try {
    const outcome = await openPr({ id: taskId("T-1"), force: true, wait: true, ready: false }).then(
      (result): WaitOutcome => ({ result, caught: null }),
      (caught: unknown): WaitOutcome => ({ result: null, caught }),
    );
    return { ...outcome, slept };
  } finally {
    Date.now = realNow;
    Bun.sleep = realSleep;
    process.chdir(realCwd);
    Object.assign(process.env, savedEnv);
  }
}

test("--wait with checks that stay pending times out with ci-timeout and the pending checks", async () => {
  await commit(taskWorktree, "b.txt");
  const gh = await installGh();
  await gh.setChecks("unit\tpending\t0\thttps://x/2\n", 8);
  const { caught, slept } = await waitOnFakeClock(gh.env);
  expect(caught).toMatchObject({
    code: "ci-timeout",
    details: {
      ci: {
        state: "pending",
        checks: [{ name: "unit", state: "pending", time: "0", url: "https://x/2" }],
      },
    },
  });
  expect(slept).toBeGreaterThanOrEqual(HALF_HOUR_MS);
});

test("--wait with no checks gives ci none after the register window and exits 0", async () => {
  await commit(taskWorktree, "b.txt");
  const gh = await installGh();
  await gh.setChecks("", 0);
  const { result, caught, slept } = await waitOnFakeClock(gh.env);
  expect(caught).toBeNull();
  expect(result?.ci).toEqual({ state: "none", checks: [] });
  expect(slept).toBeGreaterThanOrEqual(2 * ONE_MINUTE_MS);
  expect(slept).toBeLessThan(HALF_HOUR_MS);
});

test("--wait keeps polling through a pending line until the checks pass", async () => {
  await commit(taskWorktree, "b.txt");
  const gh = await installGh();
  await gh.setCheckSequence([
    "unit\tpending\t0\thttps://x/2\n",
    "unit\tpending\t0\thttps://x/2\n",
    "unit\tpass\t2m\thttps://x/2\n",
  ]);
  const { result, caught, slept } = await waitOnFakeClock(gh.env);
  expect(caught).toBeNull();
  expect(result?.ci?.state).toBe("pass");
  expect(slept).toBeGreaterThan(0);
  expect(slept).toBeLessThan(HALF_HOUR_MS);
});
