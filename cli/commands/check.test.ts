import { afterEach, describe, expect, test } from "bun:test";
import path from "node:path";
import type { CheckTier } from "../../domain/checks.ts";
import { taskId } from "../../domain/ids.ts";
import { files } from "../infra/files.ts";
import { git } from "../infra/git.ts";
import { tenbox } from "../test/cli.ts";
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

function manifest(checks: unknown): string {
  return JSON.stringify({ project: "demo", checks });
}

async function setup(checks: unknown): Promise<void> {
  project = await makeTempProject({ "tenbox.yaml": manifest(checks) });
  taskWorktree = await project.addTaskWorktree("T-1");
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
  test("a green check runs once, passes, and writes the result and the log", async () => {
    await setup({ unit: `${GREEN} echo all good` });
    const r = await runChecks(input());
    expect([r.ok, r.summary]).toEqual([true, "all 1 check(s) pass"]);
    expect(r.checks[0]).toMatchObject({ name: "unit", exit_code: 0, flaky: false });
    const count = await runCount();
    expect(count).toBe(1);
    const written = await files.read(path.join(taskWorktree, ".tenbox", "checks.json"));
    const logged = await files.read(path.join(taskWorktree, ".tenbox", "checks", "unit.log"));
    expect(written).toContain('"ok": true');
    expect(r.file).toBe(path.join(".tenbox", "checks.json"));
    expect(r.checks[0]?.log).toBe(path.join(".tenbox", "checks", "unit.log"));
    expect(logged).toBe("all good\n");
  });

  test("a check that fails in both runs fails, and the log holds both runs", async () => {
    await setup({ unit: ALWAYS });
    const r = await runChecks(input());
    expect([r.ok, r.summary]).toEqual([
      false,
      "unit: failed with exit 1, log .tenbox/checks/unit.log",
    ]);
    expect(r.checks[0]).toMatchObject({ exit_code: 1, flaky: false });
    const count = await runCount();
    expect(count).toBe(2);
    const logged = await files.read(path.join(taskWorktree, ".tenbox", "checks", "unit.log"));
    expect(logged).toBe("boom\n\n--- rerun ---\nboom\n");
  });

  test("a check that fails once and passes on the rerun is flaky and passes", async () => {
    await setup({ unit: FLAKY_ONCE });
    const r = await runChecks(input());
    expect(r.ok).toBe(true);
    expect(r.checks[0]).toMatchObject({ exit_code: 0, flaky: true });
    expect(r.summary).toBe(
      "all 1 check(s) pass\nunit: flaky, failed and then passed on the rerun, log .tenbox/checks/unit.log",
    );
  });

  test("a branch without a commit is no-head", async () => {
    await setup({ unit: GREEN });
    await git.run(["checkout", "-q", "--orphan", "empty"], taskWorktree);
    await expect(runChecks(input())).rejects.toMatchObject({ code: "no-head" });
  });

  test("no checks anywhere is an error", async () => {
    project = await makeTempProject({ "tenbox.yaml": JSON.stringify({ project: "demo" }) });
    taskWorktree = await project.addTaskWorktree("T-1");
    startCwd = process.cwd();
    process.chdir(taskWorktree);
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
    expect(r.file).toBe(path.join(".tenbox", "checks.json"));
  });

  test("full runs only the full checks into checks-full.json; a failed check is not ok", async () => {
    await setup(tiers);
    const r = await runChecks({ ...input(), tier: "full" });
    expect([r.ok, r.tier, r.checks.map((c) => c.name)]).toEqual([false, "full", ["b"]]);
    const ran = await calls();
    expect(ran).toEqual(["full", "full"]);
    expect(r.file).toBe(path.join(".tenbox", "checks-full.json"));
    const written = await files.read(path.join(taskWorktree, r.file));
    expect(written).toContain('"tier": "full"');
  });

  test("a flat manifest has no full checks: ok with none run", async () => {
    await setup({ unit: GREEN });
    const r = await runChecks({ ...input(), tier: "full" });
    const ran = await calls();
    expect([r.ok, r.checks, ran]).toEqual([true, [], []]);
  });

  test("a check in both tiers fails with a manifest error naming it", async () => {
    await setup({ fast: { lint: "true" }, full: { lint: "true" } });
    await expect(runChecks(input())).rejects.toThrow(/lint/);
  });

  test("an unknown --tier is a usage error", async () => {
    await setup(tiers);
    const r = await tenbox(["check", "T-1", "--tier", "other"], taskWorktree);
    expect(r.code).toBe(2);
  });
});
