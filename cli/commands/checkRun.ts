import path from "node:path";
import {
  CHECK_TIER,
  type CheckOutcome,
  type CheckResult,
  type FailedCheckText,
  failedOutput,
  hasFailed,
} from "../../domain/checks.ts";
import { TenboxError } from "../../domain/errors/index.ts";
import { hasTryScenarios } from "../../domain/events.ts";
import type { TaskId } from "../../domain/ids.ts";
import { hasFullChecks } from "../../domain/manifests.ts";
import { durations } from "../../domain/utils.ts";
import { backingServices } from "../application/backingServices.ts";
import { projects } from "../application/projects.ts";
import { setups } from "../application/setups.ts";
import { tries } from "../application/tries.ts";
import { files } from "../infra/files.ts";
import { git } from "../infra/git.ts";
import { tenport } from "../infra/tenport.ts";
import {
  collectTier,
  type FinishedResult,
  prepareRun,
  saveCheckFinished,
  type TierRun,
} from "./check.ts";
import { startNextStep } from "./next.ts";
import type { NextResult } from "./results.ts";

export interface CheckRunInput {
  id: TaskId;
  sha: string;
}

const CLONE_PREFIX = "tenbox-check-run-";
const CHECK_TIMEOUT_MINUTES = 10;
const CHECK_TIMEOUT_MS = CHECK_TIMEOUT_MINUTES * durations.MS_PER_MINUTE;

export async function runCheckRun(input: CheckRunInput): Promise<NextResult> {
  const { id, sha } = input;
  const prepared = await prepareRun({ id, tier: CHECK_TIER.full, timeoutMs: CHECK_TIMEOUT_MS });
  const run = { ...prepared, head: sha };
  await checkOnCleanClone(run);
  return await startNextStep(id);
}

async function checkOnCleanClone(run: TierRun): Promise<void> {
  const clone = await files.makeTempDir(CLONE_PREFIX);
  try {
    await runInClone({ ...run, cwd: clone });
  } catch (e) {
    if (!(e instanceof TenboxError)) throw e;
    await saveCheckFinished(run, { ok: false, summary: e.message });
  } finally {
    await files.remove(clone);
  }
}

async function runInClone(run: TierRun): Promise<void> {
  const { project, manifest } = await projects.get(run.taskWorktree);
  await git.cloneAt({ source: project.mainDir, dir: run.cwd, sha: run.head });
  await setups.run({ taskWorktree: run.cwd, command: manifest.setup, wanted: true });
  const result = await collectWithBackingServices(run);
  if (result.ok) await buildTryImage(run);
  const finished = await withOutput(run, result);
  await saveCheckFinished(run, finished);
}

async function withOutput(run: TierRun, result: CheckResult): Promise<FinishedResult> {
  const { ok, summary } = result;
  if (ok) return { ok, summary };
  const failed = await Promise.all(
    result.checks.filter(hasFailed).map((check) => readText(run, check)),
  );
  return { ok, summary, output: failedOutput(failed) };
}

async function readText(run: TierRun, check: CheckOutcome): Promise<FailedCheckText> {
  const text = await files.read(path.join(run.taskWorktree, check.log));
  return { name: check.name, exit_code: check.exit_code, text: text ?? "" };
}

async function collectWithBackingServices(run: TierRun): Promise<CheckResult> {
  const target = { id: run.id, taskWorktree: run.taskWorktree, clone: run.cwd };
  try {
    await backingServices.start(target);
    return await collectTier(run);
  } finally {
    await backingServices.stop(target);
  }
}

async function buildTryImage(run: TierRun): Promise<void> {
  const { project, manifest } = await projects.get(run.taskWorktree);
  if (manifest.id === undefined) return;
  const task = { project: manifest.id, task: run.id };
  const folded = await tenport.getTaskState({ ...task, fullChecks: hasFullChecks(manifest) });
  if (!hasTryScenarios(folded.state)) return;
  const hasBuildService = await tries.hasBuildService(run.cwd);
  if (!hasBuildService) return;
  await tries.buildImage({ cwd: run.cwd, project: project.name, sha: run.head });
}
