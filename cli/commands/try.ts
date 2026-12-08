import { noGateError } from "../../domain/errors/events.ts";
import { unreportedScenariosError } from "../../domain/errors/tries.ts";
import { usageError } from "../../domain/errors/usage.ts";
import {
  type FoldedState,
  foldEvents,
  scenarioOutcome,
  type TenportEventBody,
  tryCallMade,
  tryDbQueried,
  tryFinished,
  tryLogsRead,
  tryScenarioFinished,
  tryScenarios,
  tryWritten,
} from "../../domain/events.ts";
import type { TaskId } from "../../domain/ids.ts";
import { taskDirLink } from "../../domain/taskDirs.ts";
import { answerOf } from "../../domain/tries.ts";
import { events } from "../application/events.ts";
import { type ProjectRequest, type TryTarget, tries } from "../application/tries.ts";
import { git } from "../infra/git.ts";
import { startStepOfTask } from "./next.ts";
import { getWorktreeTask, saveRecord, type WorktreeTask } from "./record.ts";
import type {
  NextResult,
  RecordResult,
  TryCallResult,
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

async function saveTryRecord(gated: GatedTask, body: TenportEventBody): Promise<void> {
  await events.save({ taskDir: taskDirLink(gated.taskWorktree), body });
}

export async function queryTryDatabase(input: TryDbInput): Promise<TryDbResult> {
  const { id, sql } = input;
  const gated = await getGatedTask(id);
  const { task, target } = gated;
  const rows = await tries.queryDatabase({ target, sql });
  await saveTryRecord(gated, tryDbQueried({ ...task, sha: target.sha, sql, rows }));
  return { ok: true, task: id, rows };
}

export interface TryLogsInput {
  id: TaskId;
  since: string | undefined;
}

export async function showTryLogs(input: TryLogsInput): Promise<TryLogsResult> {
  const { id, since } = input;
  const gated = await getGatedTask(id);
  const { task, target } = gated;
  const lines = await tries.readLogs({ target, since });
  await saveTryRecord(
    gated,
    tryLogsRead({ ...task, sha: target.sha, since: since ?? null, lines }),
  );
  return { ok: true, task: id, lines };
}

export interface TryCallInput {
  id: TaskId;
  request: ProjectRequest;
}

export async function callTry(input: TryCallInput): Promise<TryCallResult> {
  const { id, request } = input;
  const gated = await getGatedTask(id);
  const { task, target } = gated;
  const { status, text } = await tries.callProject({ target, request });
  const { method, path, body } = request;
  const made = { ...task, sha: target.sha, method, path, body, status, answer: text };
  await saveTryRecord(gated, tryCallMade(made));
  return { ok: true, task: id, status, answer: answerOf(text) };
}

export interface TryScenarioInput {
  id: TaskId;
  scenario: number;
  errors: string[];
}

export async function reportScenario(input: TryScenarioInput): Promise<RecordResult> {
  const { id, scenario, errors } = input;
  const gated = await getGatedTask(id);
  const { task, target, state } = gated;
  const scenarios = tryScenarios(state);
  const text = scenarios[scenario - 1];
  if (text === undefined)
    throw usageError(`try scenario takes a number from 1 to ${scenarios.length}`);
  const ok = errors.length === 0;
  const body = tryScenarioFinished({ ...task, sha: target.sha, scenario, text, ok, errors });
  const event = await events.save({ taskDir: taskDirLink(gated.taskWorktree), body });
  return { ok: true, task: id, event };
}

export async function finishTry(input: TryDoneInput): Promise<NextResult> {
  const { id, errors } = input;
  const gated = await getGatedTask(id);
  const { task, taskWorktree, state, target } = gated;
  const ran = state.tryRunsSinceGate.some((run) => run.sha === target.sha);
  if (!ran) {
    const outcome = scenarioOutcome(state, target.sha);
    if (outcome.unreported.length > 0) throw unreportedScenariosError(outcome.unreported);
    const found = [...outcome.errors, ...errors];
    const body = tryFinished({ ...task, sha: target.sha, ok: found.length === 0, errors: found });
    await events.save({ taskDir: taskDirLink(taskWorktree), body });
  }
  await tries.stopRuntime(target);
  return await startStepOfTask(id);
}
