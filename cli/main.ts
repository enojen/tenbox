#!/usr/bin/env bun
import { errorMessage, TenboxError } from "../domain/errors/index.ts";
import { HTTP_ERROR_CODE } from "../domain/errors/tools.ts";
import { isUsageError, usageError } from "../domain/errors/usage.ts";
import { laneId, type TaskId, taskId } from "../domain/ids.ts";
import {
  DEFAULT_REPORT_REPOSITORY,
  REPORT_REPOSITORIES,
  type ReportRepository,
} from "../domain/reports.ts";
import { durations } from "../domain/utils.ts";
import {
  type ArgSpec,
  flagValue,
  idArg,
  parseCommandArgs,
  positiveIntValue,
  stringListValue,
  stringValue,
  textListValue,
  textValue,
  tierValue,
  type Values,
} from "./args.ts";
import { addAgent, loginAgent } from "./commands/agent.ts";
import { answerCard } from "./commands/answer.ts";
import { askCard } from "./commands/ask.ts";
import { attachTask } from "./commands/attach.ts";
import { runChecks } from "./commands/check.ts";
import { runCheckRun } from "./commands/checkRun.ts";
import { closeTask } from "./commands/close.ts";
import { passGate } from "./commands/done.ts";
import { writeHandoff } from "./commands/handoff.ts";
import { type CommandName, commandHelp } from "./commands/help.ts";
import {
  runPreToolUseHook,
  runSessionEndHook,
  runSessionStartHook,
  runStopHook,
  runSubagentStopHook,
} from "./commands/hook.ts";
import {
  closeLane,
  decideLane,
  listLanes,
  openLane,
  showLane,
  showLaneText,
  startLane,
} from "./commands/lane.ts";
import { startNextStep } from "./commands/next.ts";
import { finishPhase, planPhase, skipPhase, startPhase } from "./commands/phase.ts";
import { openPullRequest } from "./commands/pr.ts";
import { recordProof } from "./commands/proof.ts";
import { recordDecision, recordIntent, recordNote } from "./commands/record.ts";
import { fileReport, type ReportDraftInput } from "./commands/report.ts";
import type {
  Failure,
  NextResult,
  PhaseMoveResult,
  PhasePlanResult,
  RecordResult,
  RuntimeRemovedResult,
  ScenarioStartResult,
  TaskAddResult,
  TaskAfterResult,
  TaskNewResult,
  TryRunResult,
} from "./commands/results.ts";
import { isPlainTextOutput, isTryRunResult } from "./commands/results.ts";
import { startTask } from "./commands/start.ts";
import { startClusterTask } from "./commands/startCluster.ts";
import { showStatus } from "./commands/status.ts";
import { addTask, newTask, orderTask, showTask } from "./commands/task.ts";
import {
  finishTry,
  reportScenario,
  runTryCommand,
  showTry,
  showTryLogs,
  startScenario,
  writeNoTry,
  writeScenarios,
} from "./commands/try.ts";
import { env } from "./infra/env.ts";
import { httpFailureMessage } from "./infra/http.ts";
import { log } from "./infra/log.ts";
import { processes } from "./infra/processes.ts";

interface Command extends ArgSpec {
  run(positionals: string[], values: Values): Promise<unknown>;
}

const START_USAGE =
  "tenbox start <id> [--base <branch>] [--no-setup] [--no-claude] [--force] [--cluster]";
const CHECK_USAGE = "tenbox check <id> [--tier fast|full] [--timeout 600]";
const CHECK_RUN_USAGE = "tenbox check-run <id> --sha <sha>";
const CLOSE_USAGE = "tenbox close <id> [--force]";
const ATTACH_USAGE = "tenbox attach <id>";
const AGENT_USAGE = "tenbox agent add <name> | tenbox agent login [<name>]";
const REPORT_USAGE =
  "tenbox report --title X --why X --what X --done X --evidence X [--label L]... [--repo tenbox|tenyard] | --json '{ title, why, what, done, evidence, labels }'";
const RECORD_USAGE =
  "tenbox record intent <id> --goal G [--behaviour B]... [--new-file P]... | tenbox record decision <id> --text T | tenbox record note <id> --text T";
const PROOF_USAGE = "tenbox proof <id> --behaviour B --file F --test T --failure X";
const TRY_USAGE =
  "tenbox try write <id> --scenario S [--scenario S]... | tenbox try write <id> --none --reason R | tenbox try show <id> | tenbox try logs <id> [--since T] | tenbox try scenario <id> <number> --start | tenbox try scenario <id> <number> [--error E]... | tenbox try run <id> -- <command>... | tenbox try done <id> [--error E]...";
const TASK_USAGE =
  "tenbox task show <id> | tenbox task new --project P --title T --description D --lane L --phase N [--organization O] | tenbox task add <id> --project P --lane L --phase N [--organization O] | tenbox task after <id> --project P --on <project>/<task> --lane L [--remove] [--organization O]";
const LANE_USAGE =
  "tenbox lane open <lane> --goal G | tenbox lane start <lane> | tenbox lane show <lane> [--text] | tenbox lane decision <lane> --text T [--phase N] | tenbox lane close <lane> --reason R | tenbox lane list [--all]; each takes [--organization O]";
const PHASE_USAGE =
  "tenbox phase plan <lane> --name N --done-when D | tenbox phase start <lane> <phase> | tenbox phase finish <lane> <phase> --evidence E | tenbox phase skip <lane> <phase> --reason R; each takes [--organization O]";
const HANDOFF_USAGE = "tenbox handoff --summary S --next N [--trap T]... [--question Q]...";
const HOOK_USAGE = "tenbox hook session-start|session-end|subagent-stop|pre-tool-use|stop";
const PR_USAGE = "tenbox pr <id> [--ready]";
const DONE_USAGE = "tenbox done <id>";
const NEXT_USAGE = "tenbox next <id>";
const STATUS_USAGE = "tenbox status <id>";
const ASK_USAGE = "tenbox ask <id> --question Q [--option O]... [--timeout <seconds>]";
const ANSWER_USAGE = "tenbox answer <id> --text A";
const DEFAULT_CARD_TIMEOUT_SECONDS = 1800;
const DEFAULT_TIMEOUT_SECONDS = 600;
const SUCCESS_EXIT_CODE = 0;
const USAGE_EXIT_CODE = 2;
const FAILURE_EXIT_CODE = 1;
const SIGINT_EXIT_CODE = 130;
const SIGTERM_EXIT_CODE = 143;
const STOP_SIGNALS = [
  ["SIGINT", SIGINT_EXIT_CODE],
  ["SIGTERM", SIGTERM_EXIT_CODE],
] as const;

const COMMANDS: Record<CommandName, Command> = {
  start: {
    usage: START_USAGE,
    options: {
      base: { type: "string" },
      setup: { type: "boolean", default: true },
      claude: { type: "boolean", default: true },
      force: { type: "boolean", default: false },
      cluster: { type: "boolean", default: false },
    },
    run: (positionals, values) => {
      const id = idArg(positionals, START_USAGE);
      const base = stringValue(values, "base");
      if (flagValue(values, "cluster"))
        return startClusterTask({ id, base, force: flagValue(values, "force") });
      return startTask({
        id,
        base,
        setup: flagValue(values, "setup"),
        claude: flagValue(values, "claude"),
        force: flagValue(values, "force"),
      });
    },
  },
  check: {
    usage: CHECK_USAGE,
    options: {
      tier: { type: "string" },
      timeout: { type: "string", default: String(DEFAULT_TIMEOUT_SECONDS) },
    },
    run: (positionals, values) =>
      runChecks({
        id: idArg(positionals, CHECK_USAGE),
        tier: tierValue(values),
        timeoutMs:
          (positiveIntValue(values, "timeout") ?? DEFAULT_TIMEOUT_SECONDS) *
          durations.MS_PER_SECOND,
      }),
  },
  "check-run": {
    usage: CHECK_RUN_USAGE,
    options: { sha: { type: "string" } },
    run: (positionals, values) =>
      runCheckRun({
        id: idArg(positionals, CHECK_RUN_USAGE),
        sha: textValue({ values, name: "sha", usage: CHECK_RUN_USAGE }),
      }),
  },
  close: {
    usage: CLOSE_USAGE,
    options: { force: { type: "boolean", default: false } },
    run: (positionals, values) =>
      closeTask({ id: idArg(positionals, CLOSE_USAGE), force: flagValue(values, "force") }),
  },
  attach: {
    usage: ATTACH_USAGE,
    options: {},
    run: (positionals) => attachTask(idArg(positionals, ATTACH_USAGE)),
  },
  agent: {
    usage: AGENT_USAGE,
    options: {},
    run: (positionals) => {
      const [action, ...names] = positionals;
      const [name] = names;
      if (action === "add" && names.length === 1 && name !== undefined) return addAgent(name);
      if (action === "login" && names.length <= 1) return loginAgent(name ?? null);
      throw usageError(`usage: ${AGENT_USAGE}`);
    },
  },
  report: {
    usage: REPORT_USAGE,
    options: {
      title: { type: "string" },
      why: { type: "string" },
      what: { type: "string" },
      done: { type: "string" },
      evidence: { type: "string" },
      json: { type: "string" },
      label: { type: "string", multiple: true },
      repo: { type: "string", default: DEFAULT_REPORT_REPOSITORY },
    },
    run: (positionals, values) => {
      if (positionals.length !== 0) throw usageError(`usage: ${REPORT_USAGE}`);
      return fileReport({ ...draftValues(values), repository: repositoryValue(values) });
    },
  },
  record: {
    usage: RECORD_USAGE,
    options: {
      goal: { type: "string" },
      behaviour: { type: "string", multiple: true },
      "new-file": { type: "string", multiple: true },
      text: { type: "string" },
    },
    run: (positionals, values) => runRecord(positionals, values),
  },
  proof: {
    usage: PROOF_USAGE,
    options: {
      behaviour: { type: "string" },
      file: { type: "string" },
      test: { type: "string" },
      failure: { type: "string" },
    },
    run: (positionals, values) => {
      const text = (name: string) => textValue({ values, name, usage: PROOF_USAGE });
      return recordProof({
        id: idArg(positionals, PROOF_USAGE),
        behaviour: text("behaviour"),
        file: text("file"),
        test: text("test"),
        failure: text("failure"),
      });
    },
  },
  try: {
    usage: TRY_USAGE,
    options: {
      none: { type: "boolean", default: false },
      start: { type: "boolean", default: false },
      reason: { type: "string" },
      scenario: { type: "string", multiple: true },
      error: { type: "string", multiple: true },
      since: { type: "string" },
    },
    run: (positionals, values) => {
      const [action, id, ...rest] = positionals;
      if (id === undefined) throw usageError(`usage: ${TRY_USAGE}`);
      if (action === "scenario") return runTryScenario(taskId(id), rest, values);
      if (action === "run") return runTryRun(taskId(id), rest);
      if (rest.length > 0) throw usageError(`usage: ${TRY_USAGE}`);
      if (action === "write") return runTryWrite(taskId(id), values);
      if (action === "show") return showTry(taskId(id));
      if (action === "logs")
        return showTryLogs({ id: taskId(id), since: stringValue(values, "since") });
      if (action === "done") return runTryDone(taskId(id), values);
      throw usageError(`usage: ${TRY_USAGE}`);
    },
  },
  task: {
    usage: TASK_USAGE,
    options: {
      project: { type: "string" },
      title: { type: "string" },
      description: { type: "string" },
      lane: { type: "string" },
      phase: { type: "string" },
      organization: { type: "string" },
      on: { type: "string" },
      remove: { type: "boolean", default: false },
    },
    run: (positionals, values) => {
      const [action, id, ...rest] = positionals;
      if (action === "new" && id === undefined) return runTaskNew(values);
      if (action === "after" && id !== undefined && rest.length === 0)
        return runTaskAfter({ id: taskId(id), values });
      if (action === "add" && id !== undefined && rest.length === 0)
        return runTaskAdd({ id: taskId(id), values });
      if (action !== "show" || id === undefined || rest.length > 0)
        throw usageError(`usage: ${TASK_USAGE}`);
      return showTask(taskId(id));
    },
  },
  lane: {
    usage: LANE_USAGE,
    options: {
      goal: { type: "string" },
      organization: { type: "string" },
      text: { type: "boolean", default: false },
    },
    actionOptions: {
      decision: {
        text: { type: "string" },
        phase: { type: "string" },
        organization: { type: "string" },
      },
      close: { reason: { type: "string" }, organization: { type: "string" } },
      list: { all: { type: "boolean", default: false }, organization: { type: "string" } },
    },
    run: (positionals, values) => {
      const [action, lane, ...rest] = positionals;
      if (action === "list" && lane === undefined)
        return listLanes({
          organization: organizationValue(values),
          all: flagValue(values, "all"),
        });
      if (lane === undefined || rest.length > 0) throw usageError(`usage: ${LANE_USAGE}`);
      const input = { lane: laneId(lane), organization: organizationValue(values) };
      if (action === "show") return values.text === true ? showLaneText(input) : showLane(input);
      if (action === "start") return startLane(input);
      if (action === "close")
        return closeLane({
          ...input,
          reason: textValue({ values, name: "reason", usage: LANE_USAGE }),
        });
      if (action === "decision") return decideLane({ ...input, ...decisionOf(values) });
      if (action !== "open") throw usageError(`usage: ${LANE_USAGE}`);
      return openLane({ ...input, goal: textValue({ values, name: "goal", usage: LANE_USAGE }) });
    },
  },
  phase: {
    usage: PHASE_USAGE,
    options: {
      name: { type: "string" },
      "done-when": { type: "string" },
      evidence: { type: "string" },
      reason: { type: "string" },
      organization: { type: "string" },
    },
    run: (positionals, values) => runPhase(positionals, values),
  },
  handoff: {
    usage: HANDOFF_USAGE,
    options: {
      summary: { type: "string" },
      next: { type: "string" },
      trap: { type: "string", multiple: true },
      question: { type: "string", multiple: true },
    },
    run: (positionals, values) => {
      if (positionals.length !== 0) throw usageError(`usage: ${HANDOFF_USAGE}`);
      return writeHandoff({
        summary: textValue({ values, name: "summary", usage: HANDOFF_USAGE }),
        next: textValue({ values, name: "next", usage: HANDOFF_USAGE }),
        traps: textListValue({ values, name: "trap", usage: HANDOFF_USAGE }),
        open_questions: textListValue({ values, name: "question", usage: HANDOFF_USAGE }),
      });
    },
  },
  pr: {
    usage: PR_USAGE,
    options: { ready: { type: "boolean", default: false } },
    run: (positionals, values) =>
      openPullRequest({ id: idArg(positionals, PR_USAGE), ready: flagValue(values, "ready") }),
  },
  done: {
    usage: DONE_USAGE,
    options: {},
    run: (positionals) => passGate(idArg(positionals, DONE_USAGE)),
  },
  next: {
    usage: NEXT_USAGE,
    options: {},
    run: (positionals) => startNextStep(idArg(positionals, NEXT_USAGE)),
  },
  status: {
    usage: STATUS_USAGE,
    options: {},
    run: (positionals) => showStatus(idArg(positionals, STATUS_USAGE)),
  },
  ask: {
    usage: ASK_USAGE,
    options: {
      question: { type: "string" },
      option: { type: "string", multiple: true },
      timeout: { type: "string", default: String(DEFAULT_CARD_TIMEOUT_SECONDS) },
    },
    run: (positionals, values) => {
      const flag = (name: string) => ({ values, name, usage: ASK_USAGE });
      return askCard({
        id: idArg(positionals, ASK_USAGE),
        question: textValue(flag("question")),
        options: textListValue(flag("option")),
        timeoutSeconds: positiveIntValue(values, "timeout") ?? DEFAULT_CARD_TIMEOUT_SECONDS,
      });
    },
  },
  answer: {
    usage: ANSWER_USAGE,
    options: { text: { type: "string" } },
    run: (positionals, values) =>
      answerCard({
        id: idArg(positionals, ANSWER_USAGE),
        text: textValue({ values, name: "text", usage: ANSWER_USAGE }),
      }),
  },
  hook: {
    usage: HOOK_USAGE,
    options: {},
    run: async (positionals) => {
      const [name, ...rest] = positionals;
      const hook = HOOKS.find(([candidate]) => candidate === name)?.[1];
      if (hook === undefined || rest.length > 0) throw usageError(`usage: ${HOOK_USAGE}`);
      const text = await Bun.stdin.text();
      return await hook(text);
    },
  },
};

const HOOKS = [
  ["session-start", runSessionStartHook],
  ["session-end", runSessionEndHook],
  ["subagent-stop", runSubagentStopHook],
  ["pre-tool-use", runPreToolUseHook],
  ["stop", runStopHook],
] as const;

function runTryWrite(id: TaskId, values: Values): Promise<RecordResult> {
  const flag = (name: string) => ({ values, name, usage: TRY_USAGE });
  const none = flagValue(values, "none");
  const reason = stringValue(values, "reason");
  if (stringListValue(values, "scenario").length === 0) {
    if (!none) throw usageError(`try write takes --scenario or --none; usage: ${TRY_USAGE}`);
    return writeNoTry({ id, reason: textValue(flag("reason")) });
  }
  if (none || reason !== undefined)
    throw usageError(`try write takes --scenario or --none, not both; usage: ${TRY_USAGE}`);
  return writeScenarios({ id, scenarios: textListValue(flag("scenario")) });
}

function runTryScenario(
  id: TaskId,
  rest: string[],
  values: Values,
): Promise<RecordResult | ScenarioStartResult> {
  const [number, ...extra] = rest;
  if (number === undefined || extra.length > 0)
    throw usageError(`try scenario takes the number of one scenario; usage: ${TRY_USAGE}`);
  const scenario = positiveIntValue({ scenario: number }, "scenario");
  if (scenario === undefined) throw usageError(`usage: ${TRY_USAGE}`);
  const errors = textListValue({ values, name: "error", usage: TRY_USAGE });
  if (!flagValue(values, "start")) return reportScenario({ id, scenario, errors });
  if (errors.length > 0)
    throw usageError(`try scenario --start takes no --error; usage: ${TRY_USAGE}`);
  return startScenario({ id, scenario });
}

function runTryRun(id: TaskId, command: string[]): Promise<TryRunResult> {
  if (command.length === 0)
    throw usageError(`try run takes a command after --; usage: ${TRY_USAGE}`);
  return runTryCommand({ id, command });
}

function runTryDone(id: TaskId, values: Values): Promise<NextResult | RuntimeRemovedResult> {
  return finishTry({ id, errors: textListValue({ values, name: "error", usage: TRY_USAGE }) });
}

const RECORD_KINDS = ["intent", "decision", "note"] as const;

type RecordKind = (typeof RECORD_KINDS)[number];

function runTaskNew(values: Values): Promise<TaskNewResult> {
  const text = (name: string) => textValue({ values, name, usage: TASK_USAGE });
  return newTask({
    project: text("project"),
    title: text("title"),
    description: text("description"),
    lane: laneId(text("lane")),
    phase: phaseNumber(text("phase"), TASK_USAGE),
    organization: organizationValue(values),
  });
}

interface TaskAddArgs {
  id: TaskId;
  values: Values;
}

function runTaskAdd(args: TaskAddArgs): Promise<TaskAddResult> {
  const { id, values } = args;
  const text = (name: string) => textValue({ values, name, usage: TASK_USAGE });
  return addTask({
    task: id,
    project: text("project"),
    lane: laneId(text("lane")),
    phase: phaseNumber(text("phase"), TASK_USAGE),
    organization: organizationValue(values),
  });
}

function runTaskAfter(args: TaskAddArgs): Promise<TaskAfterResult> {
  const { id, values } = args;
  const text = (name: string) => textValue({ values, name, usage: TASK_USAGE });
  const [onProject, onTask, ...extra] = text("on").split("/");
  if (!onProject || !onTask || extra.length > 0) throw usageError(`usage: ${TASK_USAGE}`);
  return orderTask({
    task: id,
    project: text("project"),
    onProject,
    onTask: taskId(onTask),
    lane: laneId(text("lane")),
    remove: flagValue(values, "remove"),
    organization: organizationValue(values),
  });
}

function runPhase(
  positionals: string[],
  values: Values,
): Promise<PhasePlanResult | PhaseMoveResult> {
  const [action, lane, phase, ...rest] = positionals;
  if (lane === undefined || rest.length > 0) throw usageError(`usage: ${PHASE_USAGE}`);
  const input = { lane: laneId(lane), organization: organizationValue(values) };
  const text = (name: string) => textValue({ values, name, usage: PHASE_USAGE });
  if (action === "plan" && phase === undefined)
    return planPhase({ ...input, name: text("name"), doneWhen: text("done-when") });
  if (phase === undefined) throw usageError(`usage: ${PHASE_USAGE}`);
  const moved = { ...input, phase: phaseNumber(phase, PHASE_USAGE) };
  if (action === "start") return startPhase(moved);
  if (action === "finish") return finishPhase({ ...moved, evidence: text("evidence") });
  if (action === "skip") return skipPhase({ ...moved, reason: text("reason") });
  throw usageError(`usage: ${PHASE_USAGE}`);
}

function decisionOf(values: Values): { text: string; phase: number | undefined } {
  return {
    text: textValue({ values, name: "text", usage: LANE_USAGE }),
    phase: positiveIntValue(values, "phase"),
  };
}

function phaseNumber(raw: string, usage: string): number {
  const phase = positiveIntValue({ phase: raw }, "phase");
  if (phase === undefined) throw usageError(`usage: ${usage}`);
  return phase;
}

function organizationValue(values: Values): string | null {
  return stringValue(values, "organization") ?? null;
}

function runRecord(positionals: string[], values: Values): Promise<RecordResult> {
  const [kind, id, ...rest] = positionals;
  const recordKind = RECORD_KINDS.find((candidate) => candidate === kind);
  if (recordKind === undefined || id === undefined || rest.length > 0)
    throw usageError(`usage: ${RECORD_USAGE}`);
  return recordOfKind(recordKind, taskId(id), values);
}

function recordOfKind(kind: RecordKind, id: TaskId, values: Values): Promise<RecordResult> {
  const flag = (name: string) => ({ values, name, usage: RECORD_USAGE });
  if (kind === "decision") return recordDecision({ id, text: textValue(flag("text")) });
  if (kind === "note") return recordNote({ id, text: textValue(flag("text")) });
  return recordIntent({
    id,
    goal: textValue(flag("goal")),
    behaviours: textListValue(flag("behaviour")),
    newFiles: textListValue(flag("new-file")),
  });
}

async function main(argv: string[]): Promise<number> {
  const [name, ...rest] = argv;
  if (name === "help" && rest[0] !== undefined) {
    printCommandHelp(rest[0]);
    return SUCCESS_EXIT_CODE;
  }
  if (!name || name === "help" || name === "--help") {
    printHelp();
    return SUCCESS_EXIT_CODE;
  }
  assertCommandName(name);
  const command = COMMANDS[name];
  const parsed = parseCommandArgs(command, rest);
  const result = await command.run(parsed.positionals, parsed.values);
  emit(result);
  return isTryRunResult(result) ? result.exit_code : SUCCESS_EXIT_CODE;
}

function assertCommandName(name: string): asserts name is CommandName {
  if (!Object.hasOwn(COMMANDS, name)) throw usageError(`unknown command: ${name}`);
}

function emit(value: unknown): void {
  if (isPlainTextOutput(value)) {
    process.stdout.write(`${value.text}\n`);
    return;
  }
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

function printHelp(): void {
  const usages = Object.entries(COMMANDS).map(([name, command]) => [name, command.usage]);
  for (const [, usage] of usages) process.stderr.write(`  ${usage}\n`);
  emit({ ok: true, commands: Object.fromEntries(usages) });
}

function printCommandHelp(name: string): void {
  assertCommandName(name);
  const result = commandHelp({ name, usage: COMMANDS[name].usage });
  process.stderr.write(`${result.help}\n`);
  emit(result);
}

function toFailure(e: unknown): Failure {
  const httpMessage = httpFailureMessage(e);
  if (httpMessage !== null) return { ok: false, error: httpMessage, code: HTTP_ERROR_CODE };
  if (!(e instanceof TenboxError)) return { ok: false, error: errorMessage(e), code: "internal" };
  const details = e.details !== undefined ? { details: e.details } : {};
  return { ok: false, error: e.message, code: e.code, ...details };
}

function reportFailure(e: unknown): number {
  const failure = toFailure(e);
  emit(failure);
  printStack(e);
  return isUsageError(e) ? USAGE_EXIT_CODE : FAILURE_EXIT_CODE;
}

function printStack(e: unknown): void {
  if (!(e instanceof Error)) return;
  const known = e instanceof TenboxError || httpFailureMessage(e) !== null;
  if (known && !env().debug) return;
  log(e.stack ?? e.message);
}

function draftValues(values: Values): ReportDraftInput {
  return {
    json: stringValue(values, "json"),
    title: stringValue(values, "title"),
    why: stringValue(values, "why"),
    what: stringValue(values, "what"),
    done: stringValue(values, "done"),
    evidence: stringValue(values, "evidence"),
    labels: stringListValue(values, "label"),
  };
}

function repositoryValue(values: Values): ReportRepository {
  const value = stringValue(values, "repo");
  const repository = REPORT_REPOSITORIES.find((candidate) => candidate === value);
  if (repository === undefined)
    throw usageError(`--repo must be ${REPORT_REPOSITORIES.join(" or ")}`);
  return repository;
}

function exitOnStop(): void {
  for (const [signal, code] of STOP_SIGNALS) {
    process.on(signal, () => {
      processes.stopAll();
      process.exit(code);
    });
  }
}

export async function runCli(argv: string[]): Promise<number> {
  try {
    return await main(argv);
  } catch (e) {
    return reportFailure(e);
  }
}

if (import.meta.main) {
  exitOnStop();
  const code = await runCli(process.argv.slice(2));
  if (code !== SUCCESS_EXIT_CODE) process.exit(code);
}
