import { z } from "zod";
import {
  CHECK_TIER,
  CHECK_TIERS,
  type CheckOutcome,
  type CheckTier,
  type JudgedCheck,
} from "./checks.ts";
import { isProjectId, isSafeName, type ProjectId, projectId, type TaskId, taskId } from "./ids.ts";
import { limitAnswer, limitItems, truncatedField } from "./tries.ts";
import type { WorktreeHead } from "./worktrees.ts";

const TENPORT_EVENT = {
  taskStarted: "task.started",
  taskClosed: "task.closed",
  checkFinished: "check.finished",
  sessionStarted: "session.started",
  sessionStopped: "session.stopped",
  intentWritten: "intent.written",
  decisionMade: "decision.made",
  noteAdded: "note.added",
  proofRecorded: "proof.recorded",
  tryWritten: "try.written",
  tryFinished: "try.finished",
  tryCallMade: "try.call_made",
  tryCommandRun: "try.command_run",
  tryDbQueried: "try.db_queried",
  tryLogsRead: "try.logs_read",
  tryScenarioFinished: "try.scenario_finished",
  runtimeFailed: "runtime.failed",
  reviewFinished: "review.finished",
  gatePassed: "gate.passed",
  cardOpened: "card.opened",
  cardAnswered: "card.answered",
  cardExpired: "card.expired",
  pullRequestOpened: "pr.opened",
} as const;

const TENPORT_EVENT_TYPES: string[] = Object.values(TENPORT_EVENT);

export const RecordedEventsSchema = z.object({ stored: z.number(), skipped: z.number() });

export const RUNS_ON = { local: "local", cluster: "cluster" } as const;

type RunsOn = (typeof RUNS_ON)[keyof typeof RUNS_ON];

interface TaskStartedBody {
  type: typeof TENPORT_EVENT.taskStarted;
  project: ProjectId;
  task: TaskId;
  branch: string;
  base: string;
  runs_on?: RunsOn;
  title?: string;
  url?: string;
}

interface TaskClosedBody {
  type: typeof TENPORT_EVENT.taskClosed;
  project: ProjectId;
  task: TaskId;
}

interface CheckRunOf extends EventTask {
  type: typeof TENPORT_EVENT.checkFinished;
  sha: string;
  tier: CheckTier;
}

interface RawCheckFinishedBody extends CheckRunOf {
  checks: CheckOutcome[];
}

interface FailedCheckRunBody extends CheckRunOf, JudgedCheck {}

type CheckFinishedBody = RawCheckFinishedBody | FailedCheckRunBody;

export interface EventTask {
  project: ProjectId;
  task: TaskId;
}

interface SessionStartedBody extends EventTask {
  type: typeof TENPORT_EVENT.sessionStarted;
  session: string;
  source: string;
}

interface SessionStoppedBody extends EventTask {
  type: typeof TENPORT_EVENT.sessionStopped;
  session: string;
  reason: string;
}

interface Intent {
  goal: string;
  behaviours: string[];
  new_files: string[];
}

interface IntentWrittenBody extends EventTask, Intent {
  type: typeof TENPORT_EVENT.intentWritten;
}

interface DecisionMadeBody extends EventTask {
  type: typeof TENPORT_EVENT.decisionMade;
  text: string;
}

interface NoteAddedBody extends EventTask {
  type: typeof TENPORT_EVENT.noteAdded;
  text: string;
}

export interface Proof {
  behaviour: string;
  file: string;
  test: string;
  failure: string;
}

interface ProofRecordedBody extends EventTask, Proof {
  type: typeof TENPORT_EVENT.proofRecorded;
}

interface NoTry {
  none: true;
  reason: string;
}

interface TryScenarios {
  scenarios: string[];
}

export type TryRecord = NoTry | TryScenarios;

type TryWrittenBody = EventTask & TryRecord & { type: typeof TENPORT_EVENT.tryWritten };

interface TryRun {
  sha: string;
  ok: boolean;
  errors: string[];
  warnings?: string[];
}

interface TryFinishedBody extends EventTask, TryRun {
  type: typeof TENPORT_EVENT.tryFinished;
}

interface TryRecordFields extends EventTask {
  sha: string;
  truncated?: true;
}

interface SidecarRecordFields {
  started_at?: string;
  duration_ms?: number;
  scenario?: number | null;
}

interface TryCallMadeBody extends TryRecordFields, SidecarRecordFields {
  type: typeof TENPORT_EVENT.tryCallMade;
  method: string;
  path: string;
  body: string | null;
  status: number;
  answer: unknown;
  request_id?: string;
  logs?: string[];
}

interface TryCommandRunBody extends TryRecordFields, SidecarRecordFields {
  type: typeof TENPORT_EVENT.tryCommandRun;
  command: string[];
  exit_code: number;
  output: string[];
}

interface TryDbQueriedBody extends TryRecordFields, SidecarRecordFields {
  type: typeof TENPORT_EVENT.tryDbQueried;
  sql: string;
  rows: unknown[];
  error?: string;
}

interface TryLogsReadBody extends TryRecordFields {
  type: typeof TENPORT_EVENT.tryLogsRead;
  since: string | null;
  lines: string[];
  scenario?: number | null;
}

interface ScenarioReport {
  sha: string;
  scenario: number;
  ok: boolean;
  errors: string[];
  warnings?: string[];
}

interface TryScenarioFinishedBody extends EventTask, ScenarioReport {
  type: typeof TENPORT_EVENT.tryScenarioFinished;
  text: string;
}

interface RuntimeFailure {
  sha: string;
  reason: string;
}

interface RuntimeFailedBody extends EventTask, RuntimeFailure {
  type: typeof TENPORT_EVENT.runtimeFailed;
}

export interface ReviewItem {
  file: string;
  lines?: string | null;
  reason: string;
}

interface ReviewFinishedBody extends EventTask {
  type: typeof TENPORT_EVENT.reviewFinished;
  message: string;
  sha?: string;
  agent?: string;
}

interface CardQuestion {
  question: string;
  options: string[];
}

interface CardOpenedBody extends EventTask, CardQuestion {
  type: typeof TENPORT_EVENT.cardOpened;
}

interface CardAnsweredBody extends EventTask {
  type: typeof TENPORT_EVENT.cardAnswered;
  card: string;
  answer: string;
}

interface CardExpiredBody extends EventTask {
  type: typeof TENPORT_EVENT.cardExpired;
  card: string;
  seconds: number;
}

interface GatePassedBody extends EventTask {
  type: typeof TENPORT_EVENT.gatePassed;
  sha: string;
}

interface PullRequestOpenedBody extends EventTask {
  type: typeof TENPORT_EVENT.pullRequestOpened;
}

export type TenportEventBody =
  | TaskStartedBody
  | TaskClosedBody
  | CheckFinishedBody
  | SessionStartedBody
  | SessionStoppedBody
  | IntentWrittenBody
  | DecisionMadeBody
  | NoteAddedBody
  | ProofRecordedBody
  | TryWrittenBody
  | TryFinishedBody
  | TryCallMadeBody
  | TryDbQueriedBody
  | TryCommandRunBody
  | TryLogsReadBody
  | TryScenarioFinishedBody
  | RuntimeFailedBody
  | ReviewFinishedBody
  | GatePassedBody
  | CardOpenedBody
  | CardAnsweredBody
  | CardExpiredBody
  | PullRequestOpenedBody;

interface Stamp {
  id: string;
  at: string;
}

export type TenportEvent = TenportEventBody & Stamp & Partial<WorktreeHead>;

export type StartedTask = Omit<TaskStartedBody, "type">;

export type ClosedTask = Omit<TaskClosedBody, "type">;

export type FinishedCheck = Omit<RawCheckFinishedBody, "type"> | Omit<FailedCheckRunBody, "type">;

export type StartedSession = Omit<SessionStartedBody, "type">;

export type StoppedSession = Omit<SessionStoppedBody, "type">;

export type WrittenIntent = Omit<IntentWrittenBody, "type">;

export type RecordedText = Omit<NoteAddedBody, "type">;

export type RecordedProof = Omit<ProofRecordedBody, "type">;

export type WrittenTry = EventTask & TryRecord;

export type FinishedTry = Omit<TryFinishedBody, "type">;

export interface MadeTryCall extends EventTask {
  sha: string;
  method: string;
  path: string;
  body: string | null;
  status: number;
  answer: string;
  started_at: string;
  duration_ms: number;
  scenario: number | null;
  request?: RequestOfCall;
}

interface RequestOfCall {
  request_id: string;
  logs: string[];
}

export interface RanTryCommand extends EventTask {
  sha: string;
  command: string[];
  exit_code: number;
  output: string[];
  started_at: string;
  duration_ms: number;
  scenario: number | null;
}

export interface QueriedTryDb extends EventTask {
  sha: string;
  sql: string;
  rows: unknown[];
  error: string | null;
  started_at: string;
  duration_ms: number;
  scenario: number | null;
}

export interface ReadTryLogs extends EventTask {
  sha: string;
  since: string | null;
  lines: string[];
  scenario: number | null;
}

export type FinishedScenario = Omit<TryScenarioFinishedBody, "type">;

export type FailedRuntime = Omit<RuntimeFailedBody, "type">;

export type OpenedCard = Omit<CardOpenedBody, "type">;

export type AnsweredCard = Omit<CardAnsweredBody, "type">;

export type ExpiredCard = Omit<CardExpiredBody, "type">;

export type FinishedReview = Omit<ReviewFinishedBody, "type">;

export function taskStarted(started: StartedTask): TenportEventBody {
  const { project, task, branch, base, runs_on, title, url } = started;
  const body: TaskStartedBody = { type: TENPORT_EVENT.taskStarted, project, task, branch, base };
  return {
    ...body,
    ...(runs_on === undefined ? {} : { runs_on }),
    ...(title ? { title } : {}),
    ...(url ? { url } : {}),
  };
}

export function taskClosed(closed: ClosedTask): TenportEventBody {
  const { project, task } = closed;
  return { type: TENPORT_EVENT.taskClosed, project, task };
}

export function checkFinished(finished: FinishedCheck): TenportEventBody {
  return { type: TENPORT_EVENT.checkFinished, ...finished };
}

export function judgedCheckOf(logged: LoggedEvent[], id: string): JudgedCheck | null {
  const found = logged.find((event) => event.id === id);
  if (found === undefined || !isTenportEvent(found)) return null;
  if (found.type !== TENPORT_EVENT.checkFinished || !("ok" in found)) return null;
  return { ok: found.ok, summary: found.summary };
}

export function sessionStarted(started: StartedSession): TenportEventBody {
  const { project, task, session, source } = started;
  return { type: TENPORT_EVENT.sessionStarted, project, task, session, source };
}

export function sessionStopped(stopped: StoppedSession): TenportEventBody {
  const { project, task, session, reason } = stopped;
  return { type: TENPORT_EVENT.sessionStopped, project, task, session, reason };
}

export function intentWritten(written: WrittenIntent): TenportEventBody {
  const { project, task, goal, behaviours, new_files } = written;
  return { type: TENPORT_EVENT.intentWritten, project, task, goal, behaviours, new_files };
}

export function decisionMade(made: RecordedText): TenportEventBody {
  const { project, task, text } = made;
  return { type: TENPORT_EVENT.decisionMade, project, task, text };
}

export function noteAdded(added: RecordedText): TenportEventBody {
  const { project, task, text } = added;
  return { type: TENPORT_EVENT.noteAdded, project, task, text };
}

export function proofRecorded(recorded: RecordedProof): TenportEventBody {
  const { project, task, behaviour, file, test, failure } = recorded;
  return { type: TENPORT_EVENT.proofRecorded, project, task, behaviour, file, test, failure };
}

export function tryWritten(written: WrittenTry): TenportEventBody {
  const { project, task } = written;
  return { type: TENPORT_EVENT.tryWritten, project, task, ...tryRecordOf(written) };
}

function tryRecordOf(record: TryRecord): TryRecord {
  if ("scenarios" in record) return { scenarios: record.scenarios };
  return { none: true, reason: record.reason };
}

export function tryFinished(finished: FinishedTry): TenportEventBody {
  const { project, task, sha, ok, errors, warnings = [] } = finished;
  return { type: TENPORT_EVENT.tryFinished, project, task, sha, ok, errors, warnings };
}

export function tryCallMade(made: MadeTryCall): TenportEventBody {
  const { project, task, sha, method, path, body, status, started_at, duration_ms, scenario } =
    made;
  const answer = limitAnswer(made.answer);
  const request = requestFields(made.request);
  return {
    type: TENPORT_EVENT.tryCallMade,
    project,
    task,
    sha,
    method,
    path,
    body,
    status,
    answer: answer.value,
    started_at,
    duration_ms,
    scenario,
    ...request.fields,
    ...truncatedField(answer.truncated || request.truncated),
  };
}

interface RequestFields {
  fields: { request_id?: string; logs?: string[] };
  truncated: boolean;
}

function requestFields(request: RequestOfCall | undefined): RequestFields {
  if (request === undefined) return { fields: {}, truncated: false };
  const logs = limitItems(request.logs);
  return {
    fields: { request_id: request.request_id, logs: logs.value },
    truncated: logs.truncated,
  };
}

export function tryCommandRun(ran: RanTryCommand): TenportEventBody {
  const { project, task, sha, command, exit_code, started_at, duration_ms, scenario } = ran;
  const output = limitItems(ran.output);
  const type = TENPORT_EVENT.tryCommandRun;
  const fields = { project, task, sha, command, exit_code, output: output.value };
  return {
    type,
    ...fields,
    started_at,
    duration_ms,
    scenario,
    ...truncatedField(output.truncated),
  };
}

export function tryDbQueried(queried: QueriedTryDb): TenportEventBody {
  const { project, task, sha, sql, error, started_at, duration_ms, scenario } = queried;
  const rows = limitItems(queried.rows);
  const type = TENPORT_EVENT.tryDbQueried;
  const errorField = error === null ? {} : { error };
  const fields = {
    project,
    task,
    sha,
    sql,
    rows: rows.value,
    ...errorField,
    started_at,
    duration_ms,
    scenario,
  };
  return { type, ...fields, ...truncatedField(rows.truncated) };
}

export function tryLogsRead(read: ReadTryLogs): TenportEventBody {
  const { project, task, sha, since, scenario } = read;
  const lines = limitItems(read.lines);
  const type = TENPORT_EVENT.tryLogsRead;
  return {
    type,
    project,
    task,
    sha,
    since,
    lines: lines.value,
    scenario,
    ...truncatedField(lines.truncated),
  };
}

export function tryScenarioFinished(finished: FinishedScenario): TenportEventBody {
  const { project, task, sha, scenario, text, ok, errors, warnings = [] } = finished;
  return {
    type: TENPORT_EVENT.tryScenarioFinished,
    project,
    task,
    sha,
    scenario,
    text,
    ok,
    errors,
    warnings,
  };
}

export function runtimeFailed(failed: FailedRuntime): TenportEventBody {
  const { project, task, sha, reason } = failed;
  return { type: TENPORT_EVENT.runtimeFailed, project, task, sha, reason };
}

export function reviewFinished(finished: FinishedReview): TenportEventBody {
  return { type: TENPORT_EVENT.reviewFinished, ...finished };
}

export function cardOpened(opened: OpenedCard): TenportEventBody {
  const { project, task, question, options } = opened;
  return { type: TENPORT_EVENT.cardOpened, project, task, question, options };
}

export function cardAnswered(answered: AnsweredCard): TenportEventBody {
  const { project, task, card, answer } = answered;
  return { type: TENPORT_EVENT.cardAnswered, project, task, card, answer };
}

export function cardExpired(expired: ExpiredCard): TenportEventBody {
  const { project, task, card, seconds } = expired;
  return { type: TENPORT_EVENT.cardExpired, project, task, card, seconds };
}

export function reviewItemLine(item: ReviewItem): string {
  const { file, lines, reason } = item;
  const where = lines === undefined || lines === null ? file : `${file}:${lines}`;
  return `${where}: ${reason}`;
}

const CheckOutcomeSchema = z.object({
  name: z.string(),
  command: z.string(),
  exit_code: z.number(),
  rerun_exit_code: z.number().nullable(),
  duration_ms: z.number(),
  timed_out: z.boolean(),
  log: z.string(),
  output: z.string(),
});

const StampFields = { id: z.string(), at: z.iso.datetime() };

const TaskEventFields = {
  ...StampFields,
  project: z.string().refine(isProjectId).transform(projectId),
  task: z.string().refine(isSafeName).transform(taskId),
  head: z.string().exactOptional(),
  clean: z.boolean().exactOptional(),
};

const TryRecordSchemaFields = {
  ...TaskEventFields,
  sha: z.string(),
  truncated: z.literal(true).exactOptional(),
  started_at: z.string().exactOptional(),
  duration_ms: z.number().exactOptional(),
  scenario: z.number().nullable().exactOptional(),
};

const SingleShapeEventSchema = z.discriminatedUnion("type", [
  z.object({
    ...TaskEventFields,
    type: z.literal(TENPORT_EVENT.taskStarted),
    branch: z.string(),
    base: z.string(),
    runs_on: z.enum(RUNS_ON).exactOptional(),
    title: z.string().exactOptional(),
    url: z.string().exactOptional(),
  }),
  z.object({ ...TaskEventFields, type: z.literal(TENPORT_EVENT.taskClosed) }),
  z.object({
    ...TaskEventFields,
    type: z.literal(TENPORT_EVENT.checkFinished),
    sha: z.string(),
    tier: z.enum(CHECK_TIER),
    ok: z.boolean(),
    summary: z.string(),
    output: z.string().exactOptional(),
    checks: z.array(CheckOutcomeSchema).exactOptional(),
  }),
  z.object({
    ...TaskEventFields,
    type: z.literal(TENPORT_EVENT.sessionStarted),
    session: z.string(),
    source: z.string(),
  }),
  z.object({
    ...TaskEventFields,
    type: z.literal(TENPORT_EVENT.sessionStopped),
    session: z.string(),
    reason: z.string(),
  }),
  z.object({
    ...TaskEventFields,
    type: z.literal(TENPORT_EVENT.intentWritten),
    goal: z.string(),
    behaviours: z.array(z.string()),
    new_files: z.array(z.string()),
  }),
  z.object({ ...TaskEventFields, type: z.literal(TENPORT_EVENT.decisionMade), text: z.string() }),
  z.object({ ...TaskEventFields, type: z.literal(TENPORT_EVENT.noteAdded), text: z.string() }),
  z.object({
    ...TaskEventFields,
    type: z.literal(TENPORT_EVENT.proofRecorded),
    behaviour: z.string(),
    file: z.string(),
    test: z.string(),
    failure: z.string(),
  }),
  z.object({
    ...TaskEventFields,
    type: z.literal(TENPORT_EVENT.tryWritten),
    none: z.literal(true),
    reason: z.string(),
  }),
  z.object({
    ...TaskEventFields,
    type: z.literal(TENPORT_EVENT.tryFinished),
    sha: z.string(),
    ok: z.boolean(),
    errors: z.array(z.string()),
    warnings: z.array(z.string()).exactOptional(),
  }),
  z.object({
    ...TryRecordSchemaFields,
    type: z.literal(TENPORT_EVENT.tryCallMade),
    method: z.string(),
    path: z.string(),
    body: z.string().nullable(),
    status: z.number(),
    answer: z.unknown(),
    request_id: z.string().exactOptional(),
    logs: z.array(z.string()).exactOptional(),
  }),
  z.object({
    ...TryRecordSchemaFields,
    type: z.literal(TENPORT_EVENT.tryCommandRun),
    command: z.array(z.string()),
    exit_code: z.number(),
    output: z.array(z.string()),
  }),
  z.object({
    ...TryRecordSchemaFields,
    type: z.literal(TENPORT_EVENT.tryDbQueried),
    sql: z.string(),
    rows: z.array(z.unknown()),
    error: z.string().exactOptional(),
  }),
  z.object({
    ...TryRecordSchemaFields,
    type: z.literal(TENPORT_EVENT.tryLogsRead),
    since: z.string().nullable(),
    lines: z.array(z.string()),
  }),
  z.object({
    ...TaskEventFields,
    type: z.literal(TENPORT_EVENT.tryScenarioFinished),
    sha: z.string(),
    scenario: z.number(),
    text: z.string(),
    ok: z.boolean(),
    errors: z.array(z.string()),
    warnings: z.array(z.string()).exactOptional(),
  }),
  z.object({
    ...TaskEventFields,
    type: z.literal(TENPORT_EVENT.runtimeFailed),
    sha: z.string(),
    reason: z.string(),
  }),
  z.object({
    ...TaskEventFields,
    type: z.literal(TENPORT_EVENT.reviewFinished),
    message: z.string(),
    sha: z.string().exactOptional(),
    agent: z.string().exactOptional(),
  }),
  z.object({ ...TaskEventFields, type: z.literal(TENPORT_EVENT.gatePassed), sha: z.string() }),
  z.object({
    ...TaskEventFields,
    type: z.literal(TENPORT_EVENT.cardOpened),
    question: z.string(),
    options: z.array(z.string()),
  }),
  z.object({
    ...TaskEventFields,
    type: z.literal(TENPORT_EVENT.cardAnswered),
    card: z.string(),
    answer: z.string(),
  }),
  z.object({
    ...TaskEventFields,
    type: z.literal(TENPORT_EVENT.cardExpired),
    card: z.string(),
    seconds: z.number(),
  }),
  z.looseObject({ ...TaskEventFields, type: z.literal(TENPORT_EVENT.pullRequestOpened) }),
]);

const ScenariosWrittenSchema = z.object({
  ...TaskEventFields,
  type: z.literal(TENPORT_EVENT.tryWritten),
  scenarios: z.array(z.string()),
});

const TenportEventSchema: z.ZodType<TenportEvent> = z.union([
  SingleShapeEventSchema,
  ScenariosWrittenSchema,
]);

const UnknownEventSchema = z.looseObject({
  ...StampFields,
  type: z.string().refine((type) => !TENPORT_EVENT_TYPES.includes(type)),
});

const LoggedEventSchema = z.union([TenportEventSchema, UnknownEventSchema]);

export type LoggedEvent = z.infer<typeof LoggedEventSchema>;

export const StoredEventSchema = z.looseObject({ position: z.number() });

export const StoredEventsSchema = z.array(StoredEventSchema);

export type StoredEvent = z.infer<typeof StoredEventSchema>;

export function loggedEventOf(stored: StoredEvent): LoggedEvent | undefined {
  const { position: _position, ...event } = stored;
  const result = LoggedEventSchema.safeParse(event);
  return result.success ? result.data : undefined;
}

function isTenportEvent(event: LoggedEvent): event is TenportEvent {
  return TENPORT_EVENT_TYPES.includes(event.type);
}

export function gatePassedInSession(logged: LoggedEvent[], session: string): boolean {
  const tenportEvents = logged.filter(isTenportEvent);
  const started = tenportEvents.findIndex(
    (event) => event.type === TENPORT_EVENT.sessionStarted && event.session === session,
  );
  const gate = tenportEvents.findLastIndex((event) => event.type === TENPORT_EVENT.gatePassed);
  return started !== -1 && gate > started;
}

export function tryScenarios(state: TaskState): string[] {
  const { try_record } = state;
  return try_record !== null && "scenarios" in try_record ? try_record.scenarios : [];
}

export interface ScenarioOutcome {
  unreported: number[];
  errors: string[];
  warnings: string[];
}

export function scenarioOutcome(state: TaskState, sha: string): ScenarioOutcome {
  const scenarios = tryScenarios(state);
  const reports = state.scenario_reports_since_gate.filter((report) => report.sha === sha);
  const unreported: number[] = [];
  const errors: string[] = [];
  const warnings: string[] = [];
  scenarios.forEach((text, index) => {
    const scenario = index + 1;
    const report = reports.findLast((found) => found.scenario === scenario);
    if (report === undefined) {
      unreported.push(scenario);
      return;
    }
    const prefix = (line: string) => `scenario ${scenario} (${text}): ${line}`;
    errors.push(...report.errors.map(prefix));
    warnings.push(...(report.warnings ?? []).map(prefix));
  });
  return { unreported, errors, warnings };
}

export type OpenCard = Omit<Card, "answer">;

export function cardAnswer(event: LoggedEvent, card: string): string | null {
  if (!isTenportEvent(event) || event.type !== TENPORT_EVENT.cardAnswered) return null;
  return event.card === card ? event.answer : null;
}

export const GATE_GAP = {
  intent: "intent",
  proof: "proof",
  cleanWorktree: "clean-worktree",
  fastCheck: "fast-check",
  review: "review",
  try: "try",
  note: "note",
} as const;

export type GateGap = (typeof GATE_GAP)[keyof typeof GATE_GAP];

export const NEXT_STEP = {
  worker: "worker",
  check: "check",
  try: "try",
  pullRequestWorker: "pr-worker",
  none: "none",
} as const;

export type NextStep = (typeof NEXT_STEP)[keyof typeof NEXT_STEP];

const AGENT_STEPS: readonly NextStep[] = [
  NEXT_STEP.worker,
  NEXT_STEP.try,
  NEXT_STEP.pullRequestWorker,
];

export function startsAgent(step: NextStep): boolean {
  return AGENT_STEPS.includes(step);
}

const LastCheckSchema = z.object({
  sha: z.string(),
  tier: z.enum(CHECK_TIERS),
  ok: z.boolean(),
  summary: z.string(),
  output: z.string().nullable().exactOptional(),
});

export type LastCheck = z.infer<typeof LastCheckSchema>;

const CardSchema = z.object({
  card: z.string(),
  question: z.string(),
  options: z.array(z.string()),
  answer: z.string().nullable().exactOptional(),
});

export type Card = z.infer<typeof CardSchema>;

const RuntimeFailureSchema = z.looseObject({ sha: z.string(), reason: z.string() });

const TryFailureSchema = z.union([
  z.object({ errors: z.array(z.string()) }),
  z.object({ reason: z.string() }),
]);

export type TryFailure = z.infer<typeof TryFailureSchema>;

const TryRunSchema = z.looseObject({
  sha: z.string(),
  ok: z.boolean(),
  errors: z.array(z.string()),
});

const TaskStateSchema = z.looseObject({
  intent: z
    .looseObject({
      goal: z.string(),
      behaviours: z.array(z.string()),
      new_files: z.array(z.string()),
    })
    .nullable(),
  decisions: z.array(z.string()),
  last_check: LastCheckSchema.nullable(),
  last_note: z.string().nullable(),
  try_record: z
    .union([
      z.object({ scenarios: z.array(z.string()) }),
      z.object({ none: z.boolean(), reason: z.string() }),
    ])
    .nullable(),
  try_runs: z.array(TryRunSchema),
  try_runs_since_gate: z.array(TryRunSchema),
  scenario_reports_since_gate: z.array(
    z.looseObject({
      sha: z.string(),
      scenario: z.number(),
      ok: z.boolean(),
      errors: z.array(z.string()),
      warnings: z.array(z.string()).exactOptional(),
    }),
  ),
  try_record_times_since_gate: z.array(z.string()),
  recorded_scenarios_since_gate: z.array(z.number()),
  runtime_failures: z.array(RuntimeFailureSchema),
  reviews: z.array(
    z.looseObject({
      items: z.array(
        z.looseObject({
          file: z.string(),
          lines: z.string().nullable().exactOptional(),
          reason: z.string(),
        }),
      ),
    }),
  ),
  gates: z.array(z.string()),
  cards: z.array(CardSchema),
  running_sessions: z.array(z.string()),
  runs_on: z.enum(Object.values(RUNS_ON)),
  base: z.string().nullable().exactOptional(),
});

export type TaskState = z.infer<typeof TaskStateSchema>;

export const FoldedTaskSchema = z.looseObject({
  step: z.enum(Object.values(NEXT_STEP)),
  sha: z.string().nullable(),
  gaps: z.array(z.enum(Object.values(GATE_GAP))),
  unproved: z.array(z.string()),
  card: CardSchema.nullable(),
  failed_full_check: LastCheckSchema.nullable(),
  try_failure: TryFailureSchema.nullable(),
  state: TaskStateSchema,
});

export type FoldedTask = z.infer<typeof FoldedTaskSchema>;

export const PassedGateSchema = FoldedTaskSchema.extend({
  warnings: z.array(z.enum(Object.values(GATE_GAP))),
});

export type PassedGate = z.infer<typeof PassedGateSchema>;

export const GateRefusalSchema = z.looseObject({
  detail: z.string(),
  code: z.string(),
  missing: z
    .array(z.enum(Object.values(GATE_GAP)))
    .nullable()
    .exactOptional(),
});

export function runsOnCluster(state: TaskState): boolean {
  return state.runs_on === RUNS_ON.cluster;
}

export function hasTryScenarios(state: TaskState): boolean {
  const { try_record } = state;
  return try_record !== null && "scenarios" in try_record && try_record.scenarios.length > 0;
}
