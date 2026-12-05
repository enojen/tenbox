import path from "node:path";
import { z } from "zod";
import { CHECK_TIER, type CheckTier } from "./checks.ts";
import { isProjectId, isSafeName, type ProjectId, projectId, type TaskId, taskId } from "./ids.ts";
import { jsons } from "./utils.ts";

const TENPORT_EVENT = {
  taskStarted: "task.started",
  taskClosed: "task.closed",
  checkFinished: "check.finished",
  sessionStarted: "session.started",
  intentWritten: "intent.written",
  decisionMade: "decision.made",
  noteAdded: "note.added",
  proofRecorded: "proof.recorded",
  tryWritten: "try.written",
  gatePassed: "gate.passed",
} as const;

const TENPORT_EVENT_TYPES: string[] = Object.values(TENPORT_EVENT);

export const RecordedEventsSchema = z.object({ stored: z.number(), skipped: z.number() });

interface TaskStartedBody {
  type: typeof TENPORT_EVENT.taskStarted;
  project: ProjectId;
  task: TaskId;
  branch: string;
  base: string;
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

interface TryRecord {
  none: true;
  reason: string;
}

interface TryWrittenBody extends EventTask, TryRecord {
  type: typeof TENPORT_EVENT.tryWritten;
}

interface GatePassedBody extends EventTask {
  type: typeof TENPORT_EVENT.gatePassed;
  sha: string;
}

export type TenportEventBody =
  | TaskStartedBody
  | TaskClosedBody
  | CheckFinishedBody
  | SessionStartedBody
  | IntentWrittenBody
  | DecisionMadeBody
  | NoteAddedBody
  | ProofRecordedBody
  | TryWrittenBody
  | GatePassedBody;

interface Stamp {
  id: string;
  at: string;
}

export type TenportEvent = TenportEventBody & Stamp;

export type StartedTask = Omit<TaskStartedBody, "type">;

export type ClosedTask = Omit<TaskClosedBody, "type">;

export type FinishedCheck = Omit<CheckFinishedBody, "type">;

export type StartedSession = Omit<SessionStartedBody, "type">;

export type WrittenIntent = Omit<IntentWrittenBody, "type">;

export type RecordedText = Omit<NoteAddedBody, "type">;

export type RecordedProof = Omit<ProofRecordedBody, "type">;

export type WrittenTry = Omit<TryWrittenBody, "type">;

export function taskStarted(started: StartedTask): TenportEventBody {
  const { project, task, branch, base } = started;
  return { type: TENPORT_EVENT.taskStarted, project, task, branch, base };
}

export function taskClosed(closed: ClosedTask): TenportEventBody {
  const { project, task } = closed;
  return { type: TENPORT_EVENT.taskClosed, project, task };
}

export function checkFinished(finished: FinishedCheck): TenportEventBody {
  const { project, task, sha, tier, ok, summary } = finished;
  return { type: TENPORT_EVENT.checkFinished, project, task, sha, tier, ok, summary };
}

export function sessionStarted(started: StartedSession): TenportEventBody {
  const { project, task, session, source } = started;
  return { type: TENPORT_EVENT.sessionStarted, project, task, session, source };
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
  const { project, task, none, reason } = written;
  return { type: TENPORT_EVENT.tryWritten, project, task, none, reason };
}

const StampFields = { id: z.string(), at: z.iso.datetime() };

const TaskEventFields = {
  ...StampFields,
  project: z.string().refine(isProjectId).transform(projectId),
  task: z.string().refine(isSafeName).transform(taskId),
};

const TenportEventSchema: z.ZodType<TenportEvent> = z.discriminatedUnion("type", [
  z.object({
    ...TaskEventFields,
    type: z.literal(TENPORT_EVENT.taskStarted),
    branch: z.string(),
    base: z.string(),
  }),
  z.object({ ...TaskEventFields, type: z.literal(TENPORT_EVENT.taskClosed) }),
  z.object({
    ...TaskEventFields,
    type: z.literal(TENPORT_EVENT.checkFinished),
    sha: z.string(),
    tier: z.enum(CHECK_TIER),
    ok: z.boolean(),
    summary: z.string(),
  }),
  z.object({
    ...TaskEventFields,
    type: z.literal(TENPORT_EVENT.sessionStarted),
    session: z.string(),
    source: z.string(),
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
  z.object({ ...TaskEventFields, type: z.literal(TENPORT_EVENT.gatePassed), sha: z.string() }),
]);

const UnknownEventSchema = z.looseObject({
  ...StampFields,
  type: z.string().refine((type) => !TENPORT_EVENT_TYPES.includes(type)),
});

const LoggedEventSchema = z.union([TenportEventSchema, UnknownEventSchema]);

export type LoggedEvent = z.infer<typeof LoggedEventSchema>;

export function readLoggedEvent(text: string): LoggedEvent | undefined {
  const result = jsons.check(LoggedEventSchema, text);
  return result.ok ? result.value : undefined;
}

const StoredEventSchema = z.looseObject({ position: z.number() });

export const StoredEventsSchema = z.array(StoredEventSchema);

export type StoredEvent = z.infer<typeof StoredEventSchema>;

export function loggedEventOf(stored: StoredEvent): LoggedEvent | undefined {
  const { position: _position, ...event } = stored;
  const result = LoggedEventSchema.safeParse(event);
  return result.success ? result.data : undefined;
}

export function joinEvents(logged: LoggedEvent[], stored: LoggedEvent[]): LoggedEvent[] {
  const byId = new Map<string, LoggedEvent>();
  for (const event of [...logged, ...stored]) if (!byId.has(event.id)) byId.set(event.id, event);
  return [...byId.values()].sort(byTime);
}

function byTime(a: LoggedEvent, b: LoggedEvent): number {
  return a.at.localeCompare(b.at) || a.id.localeCompare(b.id);
}

function isTenportEvent(event: LoggedEvent): event is TenportEvent {
  return TENPORT_EVENT_TYPES.includes(event.type);
}

export interface LastCheck {
  sha: string;
  tier: CheckTier;
  ok: boolean;
  summary: string;
}

export interface FoldedState {
  intent: Intent | null;
  decisions: string[];
  proofs: Proof[];
  lastCheck: LastCheck | null;
  lastNote: string | null;
  tryRecord: TryRecord | null;
  gates: string[];
}

const EMPTY_STATE: FoldedState = {
  intent: null,
  decisions: [],
  proofs: [],
  lastCheck: null,
  lastNote: null,
  tryRecord: null,
  gates: [],
};

export function foldEvents(events: LoggedEvent[]): FoldedState {
  return events.filter(isTenportEvent).reduce(foldEvent, EMPTY_STATE);
}

function foldEvent(state: FoldedState, event: TenportEvent): FoldedState {
  switch (event.type) {
    case TENPORT_EVENT.intentWritten:
      return { ...state, intent: intentOf(event) };
    case TENPORT_EVENT.decisionMade:
      return { ...state, decisions: [...state.decisions, event.text] };
    case TENPORT_EVENT.noteAdded:
      return { ...state, lastNote: event.text };
    case TENPORT_EVENT.proofRecorded:
      return { ...state, proofs: [...state.proofs, proofOf(event)] };
    case TENPORT_EVENT.checkFinished:
      return { ...state, lastCheck: lastCheckOf(event) };
    case TENPORT_EVENT.tryWritten:
      return { ...state, tryRecord: { none: event.none, reason: event.reason } };
    case TENPORT_EVENT.gatePassed:
      return { ...state, gates: [...state.gates, event.sha] };
    default:
      return state;
  }
}

function intentOf(written: WrittenIntent): Intent {
  const { goal, behaviours, new_files } = written;
  return { goal, behaviours, new_files };
}

function proofOf(recorded: RecordedProof): Proof {
  const { behaviour, file, test, failure } = recorded;
  return { behaviour, file, test, failure };
}

function lastCheckOf(finished: FinishedCheck): LastCheck {
  const { sha, tier, ok, summary } = finished;
  return { sha, tier, ok, summary };
}

export function unprovedBehaviours(state: FoldedState): string[] {
  const proved = new Set(state.proofs.map((proof) => proof.behaviour));
  return (state.intent?.behaviours ?? []).filter((behaviour) => !proved.has(behaviour));
}

export function readOutboxEvent(text: string): unknown {
  return jsons.parse(text);
}

const EVENT_FILE_EXTENSION = ".json";

function eventFile(dir: string, id: string): string {
  return path.join(dir, `${id}${EVENT_FILE_EXTENSION}`);
}

export function eventLogDir(taskDir: string): string {
  return path.join(taskDir, "events");
}

export function eventLogFile(eventLog: string, id: string): string {
  return eventFile(eventLog, id);
}

export function outboxDir(projectHome: string): string {
  return path.join(projectHome, "outbox");
}

export function outboxEventFile(outbox: string, id: string): string {
  return eventFile(outbox, id);
}

export function isEventFile(name: string): boolean {
  return name.endsWith(EVENT_FILE_EXTENSION);
}
