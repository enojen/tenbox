import { noGateError } from "../../domain/errors/events.ts";
import { manifestError } from "../../domain/errors/manifests.ts";
import {
  scenarioWithoutRecordsError,
  tryNeededError,
  unreportedScenariosError,
} from "../../domain/errors/tries.ts";
import { usageError } from "../../domain/errors/usage.ts";
import {
  type EventTask,
  NEXT_STEP,
  type NextStep,
  scenarioOutcome,
  type TaskState,
  type TenportEventBody,
  tryCallMade,
  tryCommandRun,
  tryDbQueried,
  tryFinished,
  tryLogsRead,
  tryScenarioFinished,
  tryScenarios,
  tryWritten,
} from "../../domain/events.ts";
import type { TaskId } from "../../domain/ids.ts";
import { runtimeNameOf } from "../../domain/runs.ts";
import { durations } from "../../domain/utils.ts";
import {
  bodyText,
  errorsAndWarningsOfNoScenario,
  errorsAndWarningsOfScenario,
  fullScanWarnings,
  linesOfRequest,
  newRecords,
  queriesWithWhereOfScenario,
  SIDECAR_RECORD_KIND,
  type SidecarRecord,
} from "../../domain/tries.ts";
import { events } from "../application/events.ts";
import { projects } from "../application/projects.ts";
import { runs } from "../application/runs.ts";
import { type TryTarget, tries } from "../application/tries.ts";
import { env } from "../infra/env.ts";
import { files } from "../infra/files.ts";
import { git } from "../infra/git.ts";
import { getFoldedTask, startStepOfTask } from "./next.ts";
import { getWorktreeTask, saveRecord, type WorktreeTask } from "./record.ts";
import type {
  NextResult,
  RecordResult,
  RuntimeRemovedResult,
  ScenarioStartResult,
  TryLogsResult,
  TryRunResult,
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

async function refuseNoTryOfCode(worktreeTask: WorktreeTask): Promise<void> {
  const { taskWorktree, manifest } = worktreeTask;
  const globs = manifest.try?.code;
  if (globs === undefined) return;
  const changed = await git.changedFiles(taskWorktree, manifest.base);
  const matching = files.matchGlobs({ names: changed, globs });
  if (matching.length > 0) throw tryNeededError(matching);
}

export async function writeNoTry(input: NoTryInput): Promise<RecordResult> {
  const worktreeTask = await getWorktreeTask(input.id);
  await refuseNoTryOfCode(worktreeTask);
  return saveRecord(input.id, (task) => tryWritten({ ...task, none: true, reason: input.reason }));
}

export function writeScenarios(input: ScenariosInput): Promise<RecordResult> {
  return saveRecord(input.id, (task) => tryWritten({ ...task, scenarios: input.scenarios }));
}

interface GatedTask extends WorktreeTask {
  state: TaskState;
  step: NextStep;
  target: TryTarget;
}

async function getTryTask(id: TaskId): Promise<WorktreeTask> {
  const { tryRuntime, tryClone } = env();
  if (tryRuntime === null) return await getWorktreeTask(id);
  const { manifest } = await projects.get(tryClone);
  if (manifest.id === undefined) throw manifestError("tenbox.yaml has no id");
  return { taskWorktree: tryClone, task: { project: manifest.id, task: id }, manifest };
}

async function getGatedTask(id: TaskId): Promise<GatedTask> {
  const worktreeTask = await getTryTask(id);
  const { taskWorktree } = worktreeTask;
  const { state, step } = await getFoldedTask(worktreeTask);
  const sha = state.gates.at(-1);
  if (sha === undefined) {
    const head = await git.findCommit(taskWorktree, "HEAD");
    throw noGateError(head ?? "none");
  }
  return { ...worktreeTask, state, step, target: { id, sha, taskWorktree } };
}

export async function showTry(id: TaskId): Promise<TryShowResult> {
  const { state, target } = await getGatedTask(id);
  const worktree = target.taskWorktree;
  const address = await tries.findAddress(target);
  const sidecar = await tries.findSidecarAddress(target);
  const database = await tries.findDatabase(target);
  const guide = await tries.findGuide(target);
  const scenarios = tryScenarios(state);
  return { ok: true, task: id, worktree, scenarios, address, sidecar, database, guide };
}

interface TakenRecords {
  taken: SidecarRecord[];
  logLines: string[];
}

async function sendNewRecords(gated: GatedTask): Promise<TakenRecords> {
  const { task, target, state } = gated;
  const taken = await tries.takeRecords(target);
  const fresh = newRecords(taken, state.try_record_times_since_gate);
  const logLines = await logLinesFor(target, taken);
  for (const record of fresh) {
    const body = recordEvent({ ...task, sha: target.sha, record, logLines });
    await events.save(body);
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
  await events.save(body);
  return { ok: true, task: id, lines };
}

export interface TryScenarioInput {
  id: TaskId;
  scenario: number;
  errors: string[];
}

export interface TryRunInput {
  id: TaskId;
  command: string[];
}

const TRY_COMMAND_TIMEOUT_MINUTES = 10;
const TRY_COMMAND_TIMEOUT_MS = TRY_COMMAND_TIMEOUT_MINUTES * durations.MS_PER_MINUTE;

export async function runTryCommand(input: TryRunInput): Promise<TryRunResult> {
  const { id, command } = input;
  const { task, target } = await getGatedTask(id);
  const run = await tries.runCommand({ target, command, timeoutMs: TRY_COMMAND_TIMEOUT_MS });
  const exit_code = run.exitCode;
  const output = run.output.split("\n").filter((line) => line.length > 0);
  const started_at = run.startedAt;
  const duration_ms = run.durationMs;
  const scenario = run.scenario;
  const record = { ...task, sha: target.sha, command, exit_code, output };
  await events.save(tryCommandRun({ ...record, started_at, duration_ms, scenario }));
  return { ok: true, task: id, exit_code, output: run.output };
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

function writtenScenarioText(state: TaskState, scenario: number): string {
  const scenarios = tryScenarios(state);
  const text = scenarios[scenario - 1];
  if (text === undefined)
    throw usageError(`try scenario takes a number from 1 to ${scenarios.length}`);
  return text;
}

function hasRecords(
  runtime: boolean,
  state: TaskState,
  taken: SidecarRecord[],
  scenario: number,
): boolean {
  if (!runtime) return true;
  if (state.recorded_scenarios_since_gate.includes(scenario)) return true;
  return taken.some((record) => record.scenario === scenario);
}

export async function reportScenario(input: TryScenarioInput): Promise<RecordResult> {
  const { id, scenario, errors } = input;
  const gated = await getGatedTask(id);
  const { task, target, state } = gated;
  const text = writtenScenarioText(state, scenario);
  const { taken, logLines } = await sendNewRecords(gated);
  const runtime = await tries.hasRuntime(target);
  if (!hasRecords(runtime, state, taken, scenario)) throw scenarioWithoutRecordsError(scenario);
  const logs = errorsAndWarningsOfScenario(taken, logLines, scenario);
  const found = [...errors, ...logs.errors];
  const ok = found.length === 0;
  const plans = await fullScanWarningsOfScenario(target, taken, logLines, scenario);
  const warnings = [...logs.warnings, ...plans];
  const report = { ...task, sha: target.sha, scenario, text, ok, errors: found, warnings };
  const body = tryScenarioFinished(report);
  const event = await events.save(body);
  return { ok: true, task: id, event };
}

async function fullScanWarningsOfScenario(
  target: TryTarget,
  taken: SidecarRecord[],
  logLines: string[],
  scenario: number,
): Promise<string[]> {
  const database = await tries.findDatabase(target);
  if (database === null) return [];
  const queries = queriesWithWhereOfScenario(taken, logLines, scenario);
  const plans = await tries.readQueryPlans(
    target,
    queries.map((query) => query.sql),
  );
  return queries.flatMap((query, index) => fullScanWarnings(query, plans[index] ?? []));
}

async function recordWholeLog(gated: GatedTask): Promise<string[]> {
  const { task, target } = gated;
  const lines = await tries.readLogs({ target, since: undefined });
  const body = tryLogsRead({ ...task, sha: target.sha, since: null, lines, scenario: null });
  await events.save(body);
  return lines;
}

export async function finishTry(input: TryDoneInput): Promise<NextResult | RuntimeRemovedResult> {
  const { id, errors } = input;
  const gated = await getGatedTask(id);
  const { task, state, step, target } = gated;
  const ran = state.try_runs_since_gate.some((run) => run.sha === target.sha);
  if (!ran || step === NEXT_STEP.try) {
    const outcome = scenarioOutcome(state, target.sha);
    if (outcome.unreported.length > 0) throw unreportedScenariosError(outcome.unreported);
    const { taken } = await sendNewRecords(gated);
    const lines = await recordWholeLog(gated);
    const logs = errorsAndWarningsOfNoScenario(taken, lines);
    const found = [...outcome.errors, ...errors, ...logs.errors];
    const warnings = [...outcome.warnings, ...logs.warnings];
    const run = { ...task, sha: target.sha, ok: found.length === 0, errors: found, warnings };
    const body = tryFinished(run);
    await events.save(body);
  }
  const { tryRuntime } = env();
  if (tryRuntime !== null) return await removeRuntime({ id, address: tryRuntime.address });
  await tries.stopRuntime(target);
  return await startStepOfTask(id);
}

interface RuntimeOfTask {
  id: TaskId;
  address: string;
}

async function removeRuntime(input: RuntimeOfTask): Promise<RuntimeRemovedResult> {
  const runtime = runtimeNameOf(input.address);
  await runs.remove(runtime);
  return { ok: true, task: input.id, runtime };
}
