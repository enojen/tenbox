import { afterEach, describe, expect, test } from "bun:test";
import path from "node:path";
import type { CheckTier } from "../../domain/checks.ts";
import { taskId } from "../../domain/ids.ts";
import { files } from "../infra/files.ts";
import { git } from "../infra/git.ts";
import { tenbox } from "../test/cli.ts";
import { exists } from "../test/helpers.ts";
import { makeTempProject, type TempProject } from "../test/tempProject.ts";
import { runChecks } from "./check.ts";

const TIMEOUT_MS = 20_000;
const SHORT_TIMEOUT_MS = 300;
const SLOW_CHECK_SECONDS = 5;
const TIMEOUT_EXIT_CODE = 124;
const FAST: CheckTier = "fast";

const input = () => ({ id: taskId("T-1"), timeoutMs: TIMEOUT_MS, tier: FAST });

const COUNT_RUN = `n=$(cat ../../../n 2>/dev/null || echo 0); echo $((n+1)) > ../../../n;`;
const FLAKY_ONCE = `${COUNT_RUN} if [ "$n" = 0 ]; then echo boom; exit 1; fi`;
const ALWAYS = `${COUNT_RUN} echo boom; exit 1`;
const GREEN = COUNT_RUN;

let project: TempProject;
let taskWorktree: string;
let startCwd: string;

async function setup(checks: unknown): Promise<void> {
  project = await makeTempProject({
    "tenbox.yaml": JSON.stringify({ project: "demo", id: "k7f3qa", checks }),
  });
  await tenbox(["start", "T-1", "--no-claude", "--no-setup"], project.mainDir);
  taskWorktree = path.join(project.wtRoot, "demo", "T-1");
  startCwd = process.cwd();
  process.chdir(taskWorktree);
}

async function runCount(): Promise<number> {
  const text = await files.read(path.join(project.root, "n"));
  return Number(text ?? "0");
}

afterEach(async () => {
  process.chdir(startCwd);
  await project.remove();
});

describe("runChecks", () => {
  test("a green check runs once, passes, and writes the log", async () => {
    await setup({ unit: `${GREEN} echo all good` });
    const r = await runChecks(input());
    expect([r.ok, r.summary]).toEqual([true, "the fake Tenport: all pass"]);
    expect(r.checks[0]).toMatchObject({
      name: "unit",
      command: `${GREEN} echo all good`,
      exit_code: 0,
      rerun_exit_code: null,
    });
    expect(r.task_worktree).toBe(taskWorktree);
    const count = await runCount();
    expect(count).toBe(1);
    const logged = await files.read(path.join(taskWorktree, ".tenbox", "checks", "unit.log"));
    expect(r.checks[0]?.log).toBe(path.join(".tenbox", "checks", "unit.log"));
    expect(logged).toBe("all good\n");
  });

  test("a check that fails in both runs fails, and the log holds both runs", async () => {
    await setup({ unit: ALWAYS });
    const r = await runChecks(input());
    expect([r.ok, r.summary]).toEqual([false, "the fake Tenport: unit"]);
    expect(r.checks[0]).toMatchObject({ exit_code: 1, rerun_exit_code: 1 });
    const count = await runCount();
    expect(count).toBe(2);
    const logged = await files.read(path.join(taskWorktree, ".tenbox", "checks", "unit.log"));
    expect(logged).toBe("boom\n\n--- rerun ---\nboom\n");
  });

  test("a check that fails once and passes on the rerun is flaky and passes", async () => {
    await setup({ unit: FLAKY_ONCE });
    const r = await runChecks(input());
    expect(r.ok).toBe(true);
    expect(r.checks[0]).toMatchObject({ exit_code: 1, rerun_exit_code: 0 });
  });

  test("a branch without a commit is no-head", async () => {
    await setup({ unit: GREEN });
    await git.run(["checkout", "-q", "--orphan", "empty"], taskWorktree);
    await expect(runChecks(input())).rejects.toMatchObject({ code: "no-head" });
  });

  test("no checks anywhere is an error", async () => {
    await setup(undefined);
    await expect(runChecks(input())).rejects.toMatchObject({ code: "no-checks" });
  });

  test("a timed-out check fails with exit code 124", async () => {
    await setup({ slow: `sleep ${SLOW_CHECK_SECONDS}` });
    const r = await runChecks({ ...input(), timeoutMs: SHORT_TIMEOUT_MS });
    expect(r.ok).toBe(false);
    expect(r.checks[0]).toMatchObject({ exit_code: TIMEOUT_EXIT_CODE, timed_out: true });
  });
});

describe("runChecks tiers", () => {
  const tiers = {
    fast: { a: `echo fast >> '../../../calls.txt'` },
    full: { b: `echo full >> '../../../calls.txt'; exit 1` },
  };

  async function calls(): Promise<string[]> {
    const text = await files.read(path.join(project.root, "calls.txt"));
    return (text ?? "").split("\n").filter((line) => line.length > 0);
  }

  test("fast runs only the fast checks and says so", async () => {
    await setup(tiers);
    const r = await runChecks(input());
    expect([r.tier, r.checks.map((c) => c.name)]).toEqual(["fast", ["a"]]);
    const ran = await calls();
    expect(ran).toEqual(["fast"]);
  });

  test("full runs only the full checks; a failed check is not ok", async () => {
    await setup(tiers);
    const r = await runChecks({ ...input(), tier: "full" });
    expect([r.ok, r.tier, r.checks.map((c) => c.name)]).toEqual([false, "full", ["b"]]);
    const ran = await calls();
    expect(ran).toEqual(["full", "full"]);
  });

  test("a flat manifest has no full checks: ok with none run", async () => {
    await setup({ unit: GREEN });
    const r = await runChecks({ ...input(), tier: "full" });
    const ran = await calls();
    expect([r.ok, r.checks, ran]).toEqual([true, [], []]);
  });

  test("an unknown --tier is a usage error", async () => {
    await setup(tiers);
    const r = await tenbox(["check", "T-1", "--tier", "other"], taskWorktree);
    expect(r.exitCode).toBe(2);
  });
});

describe("tenbox check events", () => {
  const SHA = /^[0-9a-f]{40}$/;

  test("check sends one check.finished to Tenport, and writes no checks.json", async () => {
    await setup({ unit: GREEN });
    const head = await git.run(["rev-parse", "HEAD"], taskWorktree);
    const r = await tenbox(["check", "T-1"], taskWorktree);
    expect(r.json).toMatchObject({ ok: true, tier: "fast" });
    expect(r.json).not.toHaveProperty("file");
    const finished = {
      type: "check.finished",
      project: "k7f3qa",
      task: "T-1",
      sha: head,
      tier: "fast",
      checks: [
        expect.objectContaining({ name: "unit", exit_code: 0, rerun_exit_code: null, output: "" }),
      ],
    };
    const checkResult = await exists(path.join(taskWorktree, ".tenbox", "checks.json"));
    expect(project.tenport.events().filter((event) => event.type === "check.finished")).toEqual([
      expect.objectContaining(finished),
    ]);
    expect(
      project.tenport.events().find((event) => event.type === "check.finished"),
    ).not.toHaveProperty("ok");
    expect(head).toMatch(SHA);
    expect(checkResult).toBe(false);
  });

  test("check sends the end of the output of the last run of each check", async () => {
    await setup({ unit: `${FLAKY_ONCE.replace("echo boom", "echo first run")}; echo second run` });
    await tenbox(["check", "T-1"], taskWorktree);
    const sent = project.tenport.events().find((event) => event.type === "check.finished");
    expect(sent).toMatchObject({
      checks: [{ exit_code: 1, rerun_exit_code: 0, output: "second run\n" }],
    });
  });
});
