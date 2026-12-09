import { noGateError } from "../../domain/errors/events.ts";
import {
  readingMissingError,
  scenarioWithoutRecordsError,
  unreportedScenariosError,
} from "../../domain/errors/tries.ts";
import { usageError } from "../../domain/errors/usage.ts";
import {
  type EventTask,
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
import {
  bodyText,
  errorsAndWarningsOfNoScenario,
  errorsAndWarningsOfScenario,
  linesOfRequest,
  newRecords,
  queriesOfScenario,
  type ScenarioTrace,
  SIDECAR_RECORD_KIND,
  type SidecarRecord,
  scenarioTraceOf,
} from "../../domain/tries.ts";
import { events } from "../application/events.ts";
import { type TryTarget, tries } from "../application/tries.ts";
import { git } from "../infra/git.ts";
import { startStepOfTask } from "./next.ts";
import { getWorktreeTask, saveRecord, type WorktreeTask } from "./record.ts";
import type {
  NextResult,
  RecordResult,
  ScenarioStartResult,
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
  const sidecar = await tries.findSidecarAddress(target);
  const database = await tries.findDatabase(target);
  const guide = await tries.findGuide(target);
  const scenarios = tryScenarios(state);
  return { ok: true, task: id, scenarios, address, sidecar, database, guide };
}

interface TakenRecords {
  taken: SidecarRecord[];
  logLines: string[];
}

async function sendNewRecords(gated: GatedTask): Promise<TakenRecords> {
  const { task, target, state, taskWorktree } = gated;
  const taken = await tries.takeRecords(target);
  const fresh = newRecords(taken, state.tryRecordTimesSinceGate);
  const logLines = await logLinesFor(target, taken);
  for (const record of fresh) {
    const body = recordEvent({ ...task, sha: target.sha, record, logLines });
    await events.save({ taskDir: taskDirLink(taskWorktree), body });
  }
  return { taken, logLines };
}

async function logLinesFor(target: TryTarget, records: SidecarRecord[]): Promise<string[]> {
  const tied = records.some((record) => "request_id" in record);
  if (!tied) return [];
  return await tries.readLogs({ target, since: undefined });
}

interface RecordOfTask extends EventTask {
  sha: string;
  record: SidecarRecord;
  logLines: string[];
}

function recordEvent(input: RecordOfTask): TenportEventBody {
  const { record, logLines, ...task } = input;
  const { started_at, duration_ms, scenario } = record;
  const times = { started_at, duration_ms, scenario };
  if (record.kind === SIDECAR_RECORD_KIND.query) {
    const { sql, rows = [], error = null } = record;
    return tryDbQueried({ ...task, sql, rows, error, ...times });
  }
  const { method, path, status, request_id } = record;
  const body = bodyText(record.body);
  const answer = bodyText(record.answer) ?? "";
  const call = { ...task, method, path, body, status, answer, ...times };
  if (request_id === undefined) return tryCallMade(call);
  const request = { request_id, logs: linesOfRequest(logLines, request_id) };
  return tryCallMade({ ...call, request });
}

export interface TryLogsInput {
  id: TaskId;
  since: string | undefined;
}

export async function showTryLogs(input: TryLogsInput): Promise<TryLogsResult> {
  const { id, since } = input;
  const gated = await getGatedTask(id);
  const { task, target } = gated;
  const scenario = await tries.findScenario(target);
  const lines = await tries.readLogs({ target, since });
  const body = tryLogsRead({ ...task, sha: target.sha, since: since ?? null, lines, scenario });
  await events.save({ taskDir: taskDirLink(gated.taskWorktree), body });
  return { ok: true, task: id, lines };
}

export interface TryScenarioInput {
  id: TaskId;
  scenario: number;
  errors: string[];
  reading: string | undefined;
}

export interface ScenarioStartInput {
  id: TaskId;
  scenario: number;
}

export async function startScenario(input: ScenarioStartInput): Promise<ScenarioStartResult> {
  const { id, scenario } = input;
  const { state, target } = await getGatedTask(id);
  writtenScenarioText(state, scenario);
  await tries.startScenario({ target, scenario });
  return { ok: true, task: id, scenario };
}

function writtenScenarioText(state: FoldedState, scenario: number): string {
  const scenarios = tryScenarios(state);
  const text = scenarios[scenario - 1];
  if (text === undefined)
    throw usageError(`try scenario takes a number from 1 to ${scenarios.length}`);
  return text;
}

function hasRecords(state: FoldedState, taken: SidecarRecord[], scenario: number): boolean {
  if (state.recordedScenariosSinceGate.includes(scenario)) return true;
  return taken.some((record) => record.scenario === scenario);
}

export async function reportScenario(input: TryScenarioInput): Promise<RecordResult> {
  const { id, scenario, errors, reading } = input;
  const gated = await getGatedTask(id);
  const { task, target, state } = gated;
  const text = writtenScenarioText(state, scenario);
  const { taken, logLines } = await sendNewRecords(gated);
  if (!hasRecords(state, taken, scenario)) throw scenarioWithoutRecordsError(scenario);
  const trace = await traceOfScenario({ target, taken, logLines, scenario });
  if (reading === undefined) throw readingMissingError(scenario, trace);
  const logs = errorsAndWarningsOfScenario(taken, logLines, scenario);
  const found = [...errors, ...logs.errors];
  const ok = found.length === 0;
  const { warnings } = logs;
  const report = { ...task, sha: target.sha, scenario, text, ok, errors: found, warnings };
  const body = tryScenarioFinished({ ...report, reading, scenario_trace: trace });
  const event = await events.save({ taskDir: taskDirLink(gated.taskWorktree), body });
  return { ok: true, task: id, event };
}

interface ScenarioOfTarget extends TakenRecords {
  target: TryTarget;
  scenario: number;
}

async function traceOfScenario(input: ScenarioOfTarget): Promise<ScenarioTrace> {
  const { target, taken, logLines, scenario } = input;
  const queries = await tries.findQueries(target);
  const sqls = queries === null ? [] : queriesOfScenario(taken, logLines, scenario, queries);
  const plans = await tries.readPlans(target, sqls);
  const changes = await tries.readChanges(target);
  return scenarioTraceOf({ records: taken, lines: logLines, scenario, plans, changes });
}

async function recordWholeLog(gated: GatedTask): Promise<string[]> {
  const { task, target, taskWorktree } = gated;
  const lines = await tries.readLogs({ target, since: undefined });
  const body = tryLogsRead({ ...task, sha: target.sha, since: null, lines, scenario: null });
  await events.save({ taskDir: taskDirLink(taskWorktree), body });
  return lines;
}

export async function finishTry(input: TryDoneInput): Promise<NextResult> {
  const { id, errors } = input;
  const gated = await getGatedTask(id);
  const { task, taskWorktree, state, target } = gated;
  const ran = state.tryRunsSinceGate.some((run) => run.sha === target.sha);
  if (!ran) {
    const outcome = scenarioOutcome(state, target.sha);
    if (outcome.unreported.length > 0) throw unreportedScenariosError(outcome.unreported);
    const { taken } = await sendNewRecords(gated);
    const lines = await recordWholeLog(gated);
    const logs = errorsAndWarningsOfNoScenario(taken, lines);
    const found = [...outcome.errors, ...errors, ...logs.errors];
    const warnings = [...outcome.warnings, ...logs.warnings];
    const run = { ...task, sha: target.sha, ok: found.length === 0, errors: found, warnings };
    const body = tryFinished(run);
    await events.save({ taskDir: taskDirLink(taskWorktree), body });
  }
  await tries.stopRuntime(target);
  return await startStepOfTask(id);
}
