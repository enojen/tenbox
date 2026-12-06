import { CHECK_TIER } from "../../domain/checks.ts";
import { TenboxError } from "../../domain/errors/index.ts";
import { foldEvents, tryScenarios } from "../../domain/events.ts";
import type { TaskId } from "../../domain/ids.ts";
import { taskDirLink } from "../../domain/taskDirs.ts";
import { durations } from "../../domain/utils.ts";
import { events } from "../application/events.ts";
import { projects } from "../application/projects.ts";
import { sessions } from "../application/sessions.ts";
import { setups } from "../application/setups.ts";
import { tries } from "../application/tries.ts";
import { env } from "../infra/env.ts";
import { files } from "../infra/files.ts";
import { git } from "../infra/git.ts";
import { log } from "../infra/log.ts";
import { collectTier, prepareRun, saveCheckFinished, type TierRun } from "./check.ts";
import { sessionTargets, startNextStep } from "./next.ts";
import { getWorktreeTask } from "./record.ts";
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
  await waitForIdleSessions(id);
  return await startNextStep(id);
}

async function waitForIdleSessions(id: TaskId): Promise<void> {
  const limitMs = env().sessionWaitMs;
  const worktreeTask = await getWorktreeTask(id);
  const targets = sessionTargets(worktreeTask);
  const idle = await sessions.waitUntilIdle({ targets, limitMs });
  if (idle) return;
  const seconds = Math.round(limitMs / durations.MS_PER_SECOND);
  log(`tenbox: a session of the task is still busy after ${seconds} s; run tenbox next ${id}`);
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
  const result = await collectTier(run);
  if (result.ok) await buildTryImage(run);
  await saveCheckFinished(run, result);
}

async function buildTryImage(run: TierRun): Promise<void> {
  const { project, manifest } = await projects.get(run.taskWorktree);
  if (manifest.id === undefined) return;
  const task = { project: manifest.id, task: run.id };
  const logged = await events.list({ taskDir: taskDirLink(run.taskWorktree), task });
  if (tryScenarios(foldEvents(logged)).length === 0) return;
  await tries.buildImage({ cwd: run.cwd, project: project.name, sha: run.head });
}
