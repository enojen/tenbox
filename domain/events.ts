import { z } from "zod";
import {
  CHECK_TIER,
  CHECK_TIERS,
  type CheckOutcome,
  type CheckTier,
  type JudgedCheck,
} from "./checks.ts";
import { taskWaitingError } from "./errors/tasks.ts";
import { isProjectId, isSafeName, type ProjectId, projectId, type TaskId, taskId } from "./ids.ts";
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

const TenportEventSchema: z.ZodType<TenportEvent> = SingleShapeEventSchema;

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
  note: "note",
} as const;

export type GateGap = (typeof GATE_GAP)[keyof typeof GATE_GAP];

export const NEXT_STEP = {
  worker: "worker",
  check: "check",
  pullRequestWorker: "pr-worker",
  none: "none",
} as const;

export type NextStep = (typeof NEXT_STEP)[keyof typeof NEXT_STEP];

const AGENT_STEPS: readonly NextStep[] = [NEXT_STEP.worker, NEXT_STEP.pullRequestWorker];

export function isNextStep(step: string): step is NextStep {
  return Object.values<string>(NEXT_STEP).includes(step);
}

export function startsAgent(step: string): boolean {
  return AGENT_STEPS.some((agentStep) => agentStep === step);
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

const WaitedTaskSchema = z.object({
  project: z.string(),
  project_name: z.string(),
  task: z.string(),
});

export const FoldedTaskSchema = z.looseObject({
  step: z.string(),
  sha: z.string().nullable(),
  gaps: z.array(z.string()),
  unproved: z.array(z.string()),
  card: CardSchema.nullable(),
  failed_full_check: LastCheckSchema.nullable(),
  waits_for: WaitedTaskSchema.nullable().default(null),
  state: TaskStateSchema,
});

export type FoldedTask = z.infer<typeof FoldedTaskSchema>;

export const PassedGateSchema = FoldedTaskSchema.extend({
  warnings: z.array(z.string()),
});

export type PassedGate = z.infer<typeof PassedGateSchema>;

export const GateRefusalSchema = z.looseObject({
  detail: z.string(),
  code: z.string(),
  missing: z.array(z.string()).nullable().exactOptional(),
});

export function assertNotWaiting(task: TaskId, folded: FoldedTask): void {
  const { waits_for: waited } = folded;
  if (waited === null) return;
  throw taskWaitingError(task, `${waited.project_name}/${waited.task}`);
}

export function runsOnCluster(state: TaskState): boolean {
  return state.runs_on === RUNS_ON.cluster;
}
