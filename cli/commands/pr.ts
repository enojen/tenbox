import type { CheckResult } from "../../domain/checks.ts";
import {
  checksStaleError,
  ciFailedError,
  ciTimeoutError,
  dirtyBeforePrError,
  noCommitsError,
} from "../../domain/errors/prs.ts";
import { ghNoPrError } from "../../domain/errors/tools.ts";
import type { TaskId } from "../../domain/ids.ts";
import {
  CI_STATE,
  type CiCheck,
  ciState,
  PR_STATE,
  type PrState,
  prBody,
  prTitle,
} from "../../domain/prs.ts";
import { checksFile, checksFullFile, tenboxDir } from "../../domain/taskDirs.ts";
import { durations } from "../../domain/utils.ts";
import { taskBranch } from "../../domain/worktrees.ts";
import { checks } from "../application/checks.ts";
import { projects } from "../application/projects.ts";
import { tasks } from "../application/tasks.ts";
import { worktrees } from "../application/worktrees/index.ts";
import { GH_STATE, gh, type PrText, type TaskPr } from "../infra/gh.ts";
import { git } from "../infra/git.ts";
import { pollUntil } from "../infra/poll.ts";
import type { CiResult, PrInfo, PrResult } from "./results.ts";

export interface PrInput {
  id: TaskId;
  /** Marks the PR ready for review; without it a new PR is a draft. */
  ready: boolean;
  /** Pushes although the latest checks ran on another commit than HEAD, or never. */
  force: boolean;
  /** Polls the CI checks of the pushed PR until they finish. */
  wait: boolean;
}

interface PrRun {
  input: PrInput;
  taskWorktree: string;
  branch: string;
  base: string;
}

/** Pushes the task branch, then creates or updates its PR. */
export async function openPr(input: PrInput): Promise<PrResult> {
  const { id } = input;
  const taskWorktree = await worktrees.get(id);
  const { manifest } = await projects.get(taskWorktree);
  const branch = taskBranch(manifest.names, id);
  const run: PrRun = { input, taskWorktree, branch, base: manifest.base };
  const done = await pushAndOpen(run);
  if (input.wait) await waitForCi(run, done);
  return done;
}

async function pushAndOpen(run: PrRun): Promise<PrResult> {
  const { taskWorktree, branch } = run;
  await assertClean(taskWorktree);
  const own = await gh.findByBranch(taskWorktree, branch);
  // A squash merged branch has no commits ahead of a pulled base, so this comes first.
  if (own?.state === GH_STATE.merged) return result(run, PR_STATE.merged, own);
  await assertAhead(run);
  if (!run.input.force) await assertChecked(run.input.id, taskWorktree);
  const conflicted = await listBaseConflicts(run);
  if (conflicted.length > 0) return { ...result(run, PR_STATE.conflict, own), files: conflicted };
  await git.push(taskWorktree, branch);
  const text = await readPrText(run);
  return createOrUpdate(run, text, own);
}

const CI_INTERVAL_SECONDS = 10;
const CI_DEADLINE_MINUTES = 30;
/** GitHub needs a moment to register the checks of a new push. */
const CI_REGISTER_MINUTES = 2;
const SECONDS_PER_MINUTE = 60;
const CI_INTERVAL_MS = CI_INTERVAL_SECONDS * durations.MS_PER_SECOND;
const CI_DEADLINE_MS = CI_DEADLINE_MINUTES * SECONDS_PER_MINUTE * durations.MS_PER_SECOND;
const CI_REGISTER_MS = CI_REGISTER_MINUTES * SECONDS_PER_MINUTE * durations.MS_PER_SECOND;

/** Sets `ci` on a pushed PR; a failed or late CI throws with the whole result. */
async function waitForCi(run: PrRun, done: PrResult): Promise<void> {
  const number = done.pr?.number;
  const pushed = done.state === PR_STATE.created || done.state === PR_STATE.updated;
  if (number === undefined || !pushed) return;
  const started = Date.now();
  const latest: { checks: CiCheck[] } = { checks: [] };
  const check = async (): Promise<CiCheck[] | null> => {
    latest.checks = await gh.listChecks(run.taskWorktree, number);
    if (latest.checks.length === 0) return Date.now() - started >= CI_REGISTER_MS ? [] : null;
    return ciState(latest.checks) === CI_STATE.pending ? null : latest.checks;
  };
  const found = await pollUntil({
    check,
    deadlineMs: started + CI_DEADLINE_MS,
    intervalMs: CI_INTERVAL_MS,
  });
  const ciChecks = found ?? latest.checks;
  const ci: CiResult = { state: ciState(ciChecks), checks: ciChecks };
  done.ci = ci;
  if (ci.state === CI_STATE.fail) throw ciFailedError(done);
  if (found === null) throw ciTimeoutError(done);
}

/** The files that conflict when the branch is merged into `origin/<base>`; none without it. */
async function listBaseConflicts(run: PrRun): Promise<string[]> {
  const { taskWorktree, branch, base } = run;
  await git.fetch(taskWorktree);
  const onto = `origin/${base}`;
  const found = await git.refExists(taskWorktree, onto);
  if (!found) return [];
  return git.listMergeConflicts(taskWorktree, onto, branch);
}

const info = (pr: TaskPr | null): PrInfo | null =>
  pr === null ? null : { number: pr.number, url: pr.url, draft: pr.draft };

const result = (run: PrRun, state: PrState, pr: TaskPr | null): PrResult => ({
  ok: true,
  task: run.input.id,
  branch: run.branch,
  state,
  pr: info(pr),
});

async function assertClean(taskWorktree: string): Promise<void> {
  const dirty = await git.hasChanges(taskWorktree);
  if (dirty) throw dirtyBeforePrError(taskWorktree);
}

async function assertAhead(run: PrRun): Promise<void> {
  const merged = await git.isMerged(run.taskWorktree, run.base, run.branch);
  if (merged) throw noCommitsError(run.branch, run.base);
}

/** The last fast checks ran on the commit that is about to be pushed. */
async function assertChecked(id: TaskId, taskWorktree: string): Promise<void> {
  const head = await git.findHead(taskWorktree);
  const latest = await checks.find(checksFile(tenboxDir(taskWorktree)));
  const checked = latest?.commit ?? null;
  if (head !== null && checked === head) return;
  throw checksStaleError({ id, checked, head: head ?? "unknown" });
}

async function readPrText(run: PrRun): Promise<PrText> {
  const dir = tenboxDir(run.taskWorktree);
  const task = await tasks.find(dir);
  const tiers = await listChecks(dir);
  return { title: prTitle(run.input.id, task?.title ?? null), body: prBody(tiers) };
}

/** The last fast checks, then the last full checks when that tier ran. */
async function listChecks(dir: string): Promise<CheckResult[]> {
  const fast = await checks.find(checksFile(dir));
  const full = await checks.find(checksFullFile(dir));
  return [fast, full].filter((tier) => tier !== null);
}

async function createOrUpdate(run: PrRun, text: PrText, own: TaskPr | null): Promise<PrResult> {
  const { taskWorktree, branch, base } = run;
  const ready = run.input.ready;
  if (own?.state !== GH_STATE.open) {
    await gh.create(taskWorktree, { ...text, branch, base, draft: !ready });
    const created = await getPr(taskWorktree, branch);
    return result(run, PR_STATE.created, created);
  }
  await gh.edit(taskWorktree, own.number, text);
  if (ready && own.draft) await gh.markReady(taskWorktree, own.number);
  return result(run, PR_STATE.updated, { ...own, draft: own.draft && !ready });
}

async function getPr(taskWorktree: string, branch: string): Promise<TaskPr> {
  const pr = await gh.findByBranch(taskWorktree, branch);
  if (pr === null) throw ghNoPrError(branch);
  return pr;
}
