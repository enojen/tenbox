import { z } from "zod";
import { CHECK_TIER, CHECK_TIERS, type CheckTier } from "./checks.ts";
import { isProjectId, isSafeName, type ProjectId, projectId, type TaskId, taskId } from "./ids.ts";
import { limitAnswer, limitItems, truncatedField } from "./tries.ts";
import { jsons } from "./utils.ts";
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

interface CheckFinishedBody {
  type: typeof TENPORT_EVENT.checkFinished;
  project: ProjectId;
  task: TaskId;
  sha: string;
  tier: CheckTier;
  ok: boolean;
  summary: string;
  output?: string;
}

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

export interface NewWord {
  word: string;
  meaning: string;
}

interface Finding {
  title: string;
  why: string;
  what: string;
  done: string;
}

export interface Review {
  items: ReviewItem[];
  new_words: NewWord[];
  findings: Finding[];
  text?: string;
  sha?: string;
  agent?: string;
}

interface ReviewFinishedBody extends EventTask, Review {
  type: typeof TENPORT_EVENT.reviewFinished;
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

export type FinishedCheck = Omit<CheckFinishedBody, "type">;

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
  const { project, task, sha, tier, ok, summary, output } = finished;
  const body = { type: TENPORT_EVENT.checkFinished, project, task, sha, tier, ok, summary };
  return output === undefined ? body : { ...body, output };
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
  const { project, task } = finished;
  return { type: TENPORT_EVENT.reviewFinished, project, task, ...reviewOf(finished) };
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

const ReviewItemSchema = z.object({
  file: z.string(),
  lines: z.string().exactOptional(),
  reason: z.string(),
});

const NewWordSchema = z.object({ word: z.string(), meaning: z.string() });

const FindingSchema = z.object({
  title: z.string(),
  why: z.string(),
  what: z.string(),
  done: z.string(),
});

const ReviewFields = {
  items: z.array(ReviewItemSchema),
  new_words: z.array(NewWordSchema),
  findings: z.array(FindingSchema),
};

const ReviewBlockSchema = z.object(ReviewFields);

const JSON_BLOCK = /```json[^\n]*\n([\s\S]*?)```/g;

export function reviewOfMessage(message: string): Review {
  const block = [...message.matchAll(JSON_BLOCK)].at(-1)?.[1];
  const result = block === undefined ? null : jsons.check(ReviewBlockSchema, block);
  if (result?.ok) return result.value;
  return { items: [], new_words: [], findings: [], text: message };
}

export function reviewItemLine(item: ReviewItem): string {
  const { file, lines, reason } = item;
  const where = lines === undefined || lines === null ? file : `${file}:${lines}`;
  return `${where}: ${reason}`;
}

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
    ...ReviewFields,
    text: z.string().exactOptional(),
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

const StoredEventSchema = z.looseObject({ position: z.number() });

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

export interface FoldedState {
  intent: Intent | null;
  decisions: string[];
  proofs: Proof[];
  lastCheck: LastCheck | null;
  lastFastCheck: LastCheck | null;
  lastFullCheck: LastCheck | null;
  fullCheckSinceGate: LastCheck | null;
  lastNote: string | null;
  tryRecord: TryRecord | null;
  tryRuns: TryRun[];
  runtimeFailures: RuntimeFailure[];
  tryRunsSinceGate: TryRun[];
  scenarioReportsSinceGate: ScenarioReport[];
  tryRecordTimesSinceGate: string[];
  recordedScenariosSinceGate: number[];
  runtimeFailuresSinceGate: RuntimeFailure[];
  reviews: Review[];
  gates: string[];
  cards: Card[];
  runningSessions: string[];
  reviewSinceGate: boolean;
  pullRequestSinceGate: boolean;
  runsOn: RunsOn;
  base: string | null;
}

const EMPTY_STATE: FoldedState = {
  intent: null,
  decisions: [],
  proofs: [],
  lastCheck: null,
  lastFastCheck: null,
  lastFullCheck: null,
  fullCheckSinceGate: null,
  lastNote: null,
  tryRecord: null,
  tryRuns: [],
  runtimeFailures: [],
  tryRunsSinceGate: [],
  scenarioReportsSinceGate: [],
  tryRecordTimesSinceGate: [],
  recordedScenariosSinceGate: [],
  runtimeFailuresSinceGate: [],
  reviews: [],
  gates: [],
  cards: [],
  runningSessions: [],
  reviewSinceGate: false,
  pullRequestSinceGate: false,
  runsOn: RUNS_ON.local,
  base: null,
};

export function isClusterTask(state: FoldedState): boolean {
  return state.runsOn === RUNS_ON.cluster;
}

export function foldEvents(events: LoggedEvent[]): FoldedState {
  return events.filter(isTenportEvent).reduce(foldEvent, EMPTY_STATE);
}

export function gatePassedInSession(logged: LoggedEvent[], session: string): boolean {
  const tenportEvents = logged.filter(isTenportEvent);
  const started = tenportEvents.findIndex(
    (event) => event.type === TENPORT_EVENT.sessionStarted && event.session === session,
  );
  const gate = tenportEvents.findLastIndex((event) => event.type === TENPORT_EVENT.gatePassed);
  return started !== -1 && gate > started;
}

function foldEvent(state: FoldedState, event: TenportEvent): FoldedState {
  switch (event.type) {
    case TENPORT_EVENT.taskStarted:
      return { ...state, runsOn: event.runs_on ?? RUNS_ON.local, base: event.base };
    case TENPORT_EVENT.sessionStarted:
      return { ...state, runningSessions: withSession(state.runningSessions, event.session) };
    case TENPORT_EVENT.sessionStopped:
      return {
        ...state,
        runningSessions: state.runningSessions.filter((session) => session !== event.session),
      };
    case TENPORT_EVENT.intentWritten:
      return { ...state, intent: intentOf(event) };
    case TENPORT_EVENT.decisionMade:
      return { ...state, decisions: [...state.decisions, event.text] };
    case TENPORT_EVENT.noteAdded:
      return { ...state, lastNote: event.text };
    case TENPORT_EVENT.proofRecorded:
      return { ...state, proofs: [...state.proofs, proofOf(event)] };
    case TENPORT_EVENT.checkFinished:
      return foldCheck(state, lastCheckOf(event));
    case TENPORT_EVENT.tryWritten:
      return { ...state, tryRecord: tryRecordOf(event) };
    case TENPORT_EVENT.tryFinished:
      return withTryRun(state, tryRunOf(event));
    case TENPORT_EVENT.tryCallMade:
    case TENPORT_EVENT.tryDbQueried:
      return withRecordedScenario(withTryRecordTime(state, event.started_at), event.scenario);
    case TENPORT_EVENT.tryLogsRead:
      return withRecordedScenario(state, event.scenario);
    case TENPORT_EVENT.tryScenarioFinished:
      return {
        ...state,
        scenarioReportsSinceGate: [...state.scenarioReportsSinceGate, scenarioReportOf(event)],
      };
    case TENPORT_EVENT.runtimeFailed:
      return withRuntimeFailure(state, runtimeFailureOf(event));
    case TENPORT_EVENT.reviewFinished:
      return {
        ...state,
        reviews: keepReview(state.reviews, reviewOf(event)),
        reviewSinceGate: true,
      };
    case TENPORT_EVENT.gatePassed:
      return { ...state, gates: [...state.gates, event.sha], ...sinceGateCleared() };
    case TENPORT_EVENT.cardOpened:
      return { ...state, cards: [...state.cards, { ...cardOf(event), answer: null }] };
    case TENPORT_EVENT.cardAnswered:
      return { ...state, cards: withAnswer(state.cards, event) };
    case TENPORT_EVENT.pullRequestOpened:
      return { ...state, pullRequestSinceGate: true };
    default:
      return state;
  }
}

type SinceGate = Pick<
  FoldedState,
  | "reviewSinceGate"
  | "pullRequestSinceGate"
  | "tryRunsSinceGate"
  | "scenarioReportsSinceGate"
  | "tryRecordTimesSinceGate"
  | "recordedScenariosSinceGate"
  | "runtimeFailuresSinceGate"
  | "fullCheckSinceGate"
>;

function sinceGateCleared(): SinceGate {
  return {
    reviewSinceGate: false,
    pullRequestSinceGate: false,
    tryRunsSinceGate: [],
    scenarioReportsSinceGate: [],
    tryRecordTimesSinceGate: [],
    recordedScenariosSinceGate: [],
    runtimeFailuresSinceGate: [],
    fullCheckSinceGate: null,
  };
}

function withTryRecordTime(state: FoldedState, startedAt: string | undefined): FoldedState {
  if (startedAt === undefined) return state;
  const times = [...state.tryRecordTimesSinceGate, startedAt];
  return { ...state, tryRecordTimesSinceGate: times };
}

function withRecordedScenario(
  state: FoldedState,
  scenario: number | null | undefined,
): FoldedState {
  if (scenario === null || scenario === undefined) return state;
  const scenarios = [...state.recordedScenariosSinceGate, scenario];
  return { ...state, recordedScenariosSinceGate: scenarios };
}

function withTryRun(state: FoldedState, run: TryRun): FoldedState {
  const { tryRuns, tryRunsSinceGate } = state;
  return { ...state, tryRuns: [...tryRuns, run], tryRunsSinceGate: [...tryRunsSinceGate, run] };
}

function withRuntimeFailure(state: FoldedState, failure: RuntimeFailure): FoldedState {
  const { runtimeFailures, runtimeFailuresSinceGate } = state;
  return {
    ...state,
    runtimeFailures: [...runtimeFailures, failure],
    runtimeFailuresSinceGate: [...runtimeFailuresSinceGate, failure],
  };
}

function withSession(sessions: string[], session: string): string[] {
  return sessions.includes(session) ? sessions : [...sessions, session];
}

function cardOf(event: TenportEvent & CardOpenedBody): CardQuestion & { card: string } {
  const { id, question, options } = event;
  return { card: id, question, options };
}

function withAnswer(cards: Card[], answered: AnsweredCard): Card[] {
  return cards.map((card) =>
    card.card === answered.card ? { ...card, answer: answered.answer } : card,
  );
}

function foldCheck(state: FoldedState, check: LastCheck): FoldedState {
  const lastFastCheck = check.tier === CHECK_TIER.fast ? check : state.lastFastCheck;
  const isFull = check.tier === CHECK_TIER.full;
  const lastFullCheck = isFull ? check : state.lastFullCheck;
  const fullCheckSinceGate = isFull ? check : state.fullCheckSinceGate;
  return { ...state, lastCheck: check, lastFastCheck, lastFullCheck, fullCheckSinceGate };
}

function intentOf(written: WrittenIntent): Intent {
  const { goal, behaviours, new_files } = written;
  return { goal, behaviours, new_files };
}

function proofOf(recorded: RecordedProof): Proof {
  const { behaviour, file, test, failure } = recorded;
  return { behaviour, file, test, failure };
}

function tryRunOf(finished: FinishedTry): TryRun {
  const { sha, ok, errors, warnings = [] } = finished;
  return { sha, ok, errors, warnings };
}

function scenarioReportOf(finished: FinishedScenario): ScenarioReport {
  const { sha, scenario, ok, errors, warnings = [] } = finished;
  return { sha, scenario, ok, errors, warnings };
}

function runtimeFailureOf(failed: FailedRuntime): RuntimeFailure {
  const { sha, reason } = failed;
  return { sha, reason };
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

function reviewOf(review: Review): Review {
  const { items, new_words, findings, text, sha, agent } = review;
  const withText = text === undefined ? {} : { text };
  const withSha = sha === undefined ? {} : { sha };
  const withAgent = agent === undefined ? {} : { agent };
  return { items, new_words, findings, ...withText, ...withSha, ...withAgent };
}

function keepReview(reviews: Review[], review: Review): Review[] {
  const index =
    review.agent === undefined ? -1 : reviews.findIndex((kept) => kept.agent === review.agent);
  if (index === -1) return [...reviews, review];
  const replaced = reviews[index];
  if (replaced !== undefined && hasReport(replaced) && !hasReport(review)) return reviews;
  return reviews.map((kept, at) => (at === index ? review : kept));
}

function hasReport(review: Review): boolean {
  return review.text === undefined;
}

function lastCheckOf(finished: FinishedCheck): LastCheck {
  const { sha, tier, ok, summary, output } = finished;
  return output === undefined ? { sha, tier, ok, summary } : { sha, tier, ok, summary, output };
}

export type OpenCard = Omit<Card, "answer">;

export function openCard(state: FoldedState): OpenCard | null {
  const open = state.cards.findLast((card) => card.answer === null);
  if (open === undefined) return null;
  const { card, question, options } = open;
  return { card, question, options };
}

export function cardAnswer(state: TaskState, card: string): string | null {
  return state.cards.find((candidate) => candidate.card === card)?.answer ?? null;
}

export function newWords(state: FoldedState): NewWord[] {
  const byWord = new Map<string, NewWord>();
  for (const review of state.reviews)
    for (const word of review.new_words) byWord.set(word.word, word);
  return [...byWord.values()];
}

export function unprovedBehaviours(state: FoldedState): string[] {
  const proved = new Set(state.proofs.map((proof) => proof.behaviour));
  return (state.intent?.behaviours ?? []).filter((behaviour) => !proved.has(behaviour));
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

const WARNING_GAPS: readonly GateGap[] = [GATE_GAP.intent, GATE_GAP.note];

export interface GateInput {
  state: FoldedState;
  head: string;
  clean: boolean;
}

export function gateGaps(input: GateInput): GateGap[] {
  const { state, head, clean } = input;
  const open: [GateGap, boolean][] = [
    [GATE_GAP.intent, state.intent === null],
    [GATE_GAP.proof, unprovedBehaviours(state).length > 0],
    [GATE_GAP.cleanWorktree, !clean],
    [GATE_GAP.fastCheck, !isGreenFastCheckAt(state.lastFastCheck, head)],
    [GATE_GAP.review, !state.reviewSinceGate && !hasReviewAt(state.reviews, head)],
    [GATE_GAP.try, state.tryRecord === null],
    [GATE_GAP.note, state.lastNote === null],
  ];
  return open.filter(([, missing]) => missing).map(([gap]) => gap);
}

function hasReviewAt(reviews: Review[], head: string): boolean {
  return reviews.some((review) => review.sha === head);
}

function isGreenFastCheckAt(check: LastCheck | null, head: string): boolean {
  return check !== null && check.tier === CHECK_TIER.fast && check.ok && check.sha === head;
}

export function isWarningGap(gap: GateGap): boolean {
  return WARNING_GAPS.includes(gap);
}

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

export interface NextStepInput {
  state: FoldedState;
  hasFullChecks: boolean;
}

export function nextStep(input: NextStepInput): NextStep {
  const { state } = input;
  if (openCard(state) !== null) return NEXT_STEP.none;
  const gateSha = state.gates.at(-1);
  if (gateSha === undefined) return NEXT_STEP.worker;
  if (state.pullRequestSinceGate) return NEXT_STEP.none;
  if (!input.hasFullChecks) return NEXT_STEP.pullRequestWorker;
  return fullCheckStep(state, gateSha);
}

function fullCheckStep(state: FoldedState, gateSha: string): NextStep {
  const full = state.lastFullCheck;
  if (full === null || full.sha !== gateSha) return NEXT_STEP.check;
  if (!full.ok) return state.fullCheckSinceGate === null ? NEXT_STEP.check : NEXT_STEP.worker;
  if (tryFailureAtGate(state) !== null) return NEXT_STEP.worker;
  return needsTry(state, gateSha) ? NEXT_STEP.try : NEXT_STEP.pullRequestWorker;
}

function tryFailureAtGate(state: FoldedState): TryFailure | null {
  const gateSha = state.gates.at(-1);
  const failed = state.runtimeFailuresSinceGate.find((failure) => failure.sha === gateSha);
  if (failed !== undefined) return { reason: failed.reason };
  const run = state.tryRunsSinceGate.find((candidate) => candidate.sha === gateSha);
  if (run === undefined || run.ok || state.tryRuns.length >= MAX_TRY_RUNS) return null;
  return { errors: run.errors };
}

const MAX_TRY_RUNS = 2;

function needsTry(state: FoldedState, gateSha: string): boolean {
  const { tryRecord } = state;
  if (tryRecord === null || !("scenarios" in tryRecord)) return false;
  if (tryRecord.scenarios.length === 0) return false;
  if (state.tryRuns.length >= MAX_TRY_RUNS) return false;
  return !state.tryRunsSinceGate.some((run) => run.sha === gateSha);
}

export function failedFullCheckAtGate(input: GateInput): LastCheck | null {
  const { state, head, clean } = input;
  const full = state.fullCheckSinceGate;
  const gateSha = state.gates.at(-1);
  if (full === null || full.ok || full.sha !== gateSha) return null;
  return clean && head === gateSha ? full : null;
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
