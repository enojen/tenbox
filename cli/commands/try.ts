import { noGateError } from "../../domain/errors/events.ts";
import {
  type FoldedState,
  foldEvents,
  tryFinished,
  tryScenarios,
  tryWritten,
} from "../../domain/events.ts";
import type { TaskId } from "../../domain/ids.ts";
import { taskDirLink } from "../../domain/taskDirs.ts";
import { events } from "../application/events.ts";
import { type TryTarget, tries } from "../application/tries.ts";
import { git } from "../infra/git.ts";
import { startStepOfTask } from "./next.ts";
import { getWorktreeTask, saveRecord, type WorktreeTask } from "./record.ts";
import type {
  NextResult,
  RecordResult,
  TryDbResult,
  TryLogsResult,
  TryShowResult,
} from "./results.ts";

export interface NoTryInput {
  id: TaskId;
  reason: string;
}

export interface ScenariosInput {
  id: TaskId;
  scenarios: string[];
}

export interface TryDoneInput {
  id: TaskId;
  errors: string[];
}

export function writeNoTry(input: NoTryInput): Promise<RecordResult> {
  return saveRecord(input.id, (task) => tryWritten({ ...task, none: true, reason: input.reason }));
}

export function writeScenarios(input: ScenariosInput): Promise<RecordResult> {
  return saveRecord(input.id, (task) => tryWritten({ ...task, scenarios: input.scenarios }));
}

interface GatedTask extends WorktreeTask {
  state: FoldedState;
  target: TryTarget;
}

async function getGatedTask(id: TaskId): Promise<GatedTask> {
  const worktreeTask = await getWorktreeTask(id);
  const { taskWorktree, task } = worktreeTask;
  const logged = await events.list({ taskDir: taskDirLink(taskWorktree), task });
  const state = foldEvents(logged);
  const sha = state.gates.at(-1);
  if (sha === undefined) {
    const head = await git.findCommit(taskWorktree, "HEAD");
    throw noGateError(head ?? "none");
  }
  return { ...worktreeTask, state, target: { id, sha, taskWorktree } };
}

export async function showTry(id: TaskId): Promise<TryShowResult> {
  const { state, target } = await getGatedTask(id);
  const address = await tries.findAddress(target);
  const database = await tries.findDatabase(target);
  const guide = await tries.findGuide(target);
  return { ok: true, task: id, scenarios: tryScenarios(state), address, database, guide };
}

export interface TryDbInput {
  id: TaskId;
  sql: string;
}

export async function queryTryDatabase(input: TryDbInput): Promise<TryDbResult> {
  const { target } = await getGatedTask(input.id);
  const rows = await tries.queryDatabase({ target, sql: input.sql });
  return { ok: true, task: input.id, rows };
}

export interface TryLogsInput {
  id: TaskId;
  since: string | undefined;
}

export async function showTryLogs(input: TryLogsInput): Promise<TryLogsResult> {
  const { target } = await getGatedTask(input.id);
  const lines = await tries.readLogs({ target, since: input.since });
  return { ok: true, task: input.id, lines };
}

export async function finishTry(input: TryDoneInput): Promise<NextResult> {
  const { id, errors } = input;
  const gated = await getGatedTask(id);
  const { task, taskWorktree, state, target } = gated;
  const ran = state.tryRunsSinceGate.some((run) => run.sha === target.sha);
  const body = tryFinished({ ...task, sha: target.sha, ok: errors.length === 0, errors });
  if (!ran) await events.save({ taskDir: taskDirLink(taskWorktree), body });
  await tries.stopRuntime(target);
  const next = await startStepOfTask(id);
  await tries.removeDir(task);
  return next;
}
