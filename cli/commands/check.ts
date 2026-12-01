import path from "node:path";
import type { CheckResult, CheckRun } from "../../domain/checks.ts";
import { noHeadError } from "../../domain/errors/git.ts";
import { noBaseError } from "../../domain/errors/index.ts";
import { noChecksError } from "../../domain/errors/manifest.ts";
import type { TaskId } from "../../domain/ids.ts";
import type { CheckTier } from "../../domain/manifests.ts";
import type { Project } from "../../domain/projects.ts";
import {
  checkLogFile,
  checkLogsDir,
  checksFile,
  checksFullFile,
  taskDirLink,
} from "../../domain/taskDirs.ts";
import { checks } from "../application/checks.ts";
import { manifests } from "../application/manifests.ts";
import { projects } from "../application/projects.ts";
import { worktrees } from "../application/worktrees/index.ts";
import { env } from "../infra/env.ts";
import { files } from "../infra/files.ts";
import { git } from "../infra/git.ts";

export interface CheckInput {
  id: TaskId;
  tier: CheckTier;
  /** Default: the manifest's `base`. */
  base: string | undefined;
  timeoutMs: number;
}

/** Everything one run of a tier shares across its checks. */
interface TierRun {
  /** `.tenbox` of the task worktree: the result and the logs go here. */
  dir: string;
  tier: CheckTier;
  taskWorktree: string;
  project: Project;
  checks: Record<string, string>;
  pattern: string;
  setup: string | undefined;
  head: string;
  base: string;
  baseSha: string;
  timeoutMs: number;
}

interface CheckSetup {
  checks: Record<string, string>;
  pattern: string;
  /** The manifest's `setup`, for a baseline taken at the base commit. */
  setup: string | undefined;
}

interface Commits {
  head: string;
  baseSha: string;
}

interface NamedCheck {
  name: string;
  cmd: string;
}

const RESULT_FILES: Record<CheckTier, (dir: string) => string> = {
  fast: checksFile,
  full: checksFullFile,
};

/**
 * Runs every check of the tier in the task worktree and keeps only failures the base commit did
 * not already have: the devbox `wtbase` algorithm. Writes `.tenbox/checks.json`, or
 * `checks-full.json` for the `full` tier.
 */
export async function runChecks(input: CheckInput): Promise<CheckResult> {
  const run = await prepareRun(input);
  const results: CheckRun[] = [];
  for (const [name, cmd] of Object.entries(run.checks)) {
    const checked = await runCheck(run, { name, cmd });
    results.push(checked);
  }
  const result = buildResult(input, run, results);
  await files.writeJson(RESULT_FILES[run.tier](run.dir), result);
  return result;
}

async function prepareRun(input: CheckInput): Promise<TierRun> {
  const taskWorktree = await worktrees.get(input.id);
  const { project, manifest } = await projects.get(taskWorktree);
  const base = input.base ?? manifest.base;
  const checkSetup = await getChecks(project.mainDir, taskWorktree, input.tier);
  const dir = taskDirLink(taskWorktree);
  await files.mkdir(checkLogsDir(dir));
  const { head, baseSha } = await getCommits(taskWorktree, base);
  const timeoutMs = input.timeoutMs;
  return {
    dir,
    tier: input.tier,
    taskWorktree,
    project,
    ...checkSetup,
    head,
    base,
    baseSha,
    timeoutMs,
  };
}

/** Tenbox runs only what the manifest says; it does not guess from the project. */
async function getChecks(
  mainDir: string,
  taskWorktree: string,
  tier: CheckTier,
): Promise<CheckSetup> {
  const manifest = await manifests.get(mainDir, taskWorktree);
  const { fast, full } = manifest.checks;
  if (Object.keys(fast).length + Object.keys(full).length === 0) {
    throw noChecksError();
  }
  return {
    checks: manifest.checks[tier],
    pattern: manifest.failure_pattern ?? env().failurePattern,
    setup: manifest.setup,
  };
}

async function getCommits(taskWorktree: string, base: string): Promise<Commits> {
  const head = await git.findHead(taskWorktree);
  if (head === null) {
    throw noHeadError(taskWorktree);
  }
  const baseExists = await git.refExists(taskWorktree, `${base}^{commit}`);
  if (!baseExists) throw noBaseError(base, "not found");
  const baseSha = await git.findMergeBase(taskWorktree, base);
  if (baseSha === null) throw noBaseError(base, "has no common ancestor with HEAD");
  return { head, baseSha };
}

async function runCheck(run: TierRun, check: NamedCheck): Promise<CheckRun> {
  const { project, taskWorktree: cwd, pattern, setup, baseSha, timeoutMs } = run;
  const request = { ...check, project, cwd, pattern, setup, baseSha, timeoutMs };
  const { outcome, output } = await checks.run(request);
  const logFile = checkLogFile(run.dir, check.name);
  await files.write(logFile, output);
  return { ...outcome, log: path.relative(run.taskWorktree, logFile) };
}

function buildResult(input: CheckInput, run: TierRun, results: CheckRun[]): CheckResult {
  return {
    ok: results.every((r) => r.new_failures.length === 0),
    task: input.id,
    worktree: run.taskWorktree,
    commit: run.head,
    base: { ref: run.base, sha: run.baseSha },
    checks: results,
    summary: checks.summarize(results),
    file: path.relative(run.taskWorktree, RESULT_FILES[run.tier](run.dir)),
    tier: run.tier,
  };
}
