import path from "node:path";
import { z } from "zod";
import {
  laneClosedError,
  noPhaseError,
  phaseFinishedError,
  unknownLaneProjectError,
} from "./errors/lanes.ts";
import { isLaneId, type LaneId, laneId, type ProjectId, type TaskId } from "./ids.ts";
import type { TenportProject } from "./projects.ts";

const LANE_EVENT = {
  laneOpened: "lane.opened",
  phasePlanned: "lane.phase_planned",
  phaseStarted: "lane.phase_started",
  phaseFinished: "lane.phase_finished",
  phaseSkipped: "lane.phase_skipped",
  taskAdded: "lane.task_added",
  taskAfterAdded: "lane.task_after_added",
  taskAfterRemoved: "lane.task_after_removed",
  handoffWritten: "lane.handoff_written",
  decisionMade: "lane.decision_made",
  laneClosed: "lane.closed",
} as const;

export interface EventLane {
  organization: string;
  lane: LaneId;
}

export interface EventPhase extends EventLane {
  phase: number;
}

interface LaneOpenedBody extends EventLane {
  type: typeof LANE_EVENT.laneOpened;
  goal: string;
}

interface PhasePlannedBody extends EventPhase {
  type: typeof LANE_EVENT.phasePlanned;
  name: string;
  done_when: string;
}

interface PhaseStartedBody extends EventPhase {
  type: typeof LANE_EVENT.phaseStarted;
}

interface PhaseFinishedBody extends EventPhase {
  type: typeof LANE_EVENT.phaseFinished;
  evidence: string;
}

interface PhaseSkippedBody extends EventPhase {
  type: typeof LANE_EVENT.phaseSkipped;
  reason: string;
}

interface TaskAddedBody extends EventPhase {
  type: typeof LANE_EVENT.taskAdded;
  project: ProjectId;
  task: TaskId;
}

export interface TaskOrder extends EventLane {
  project: ProjectId;
  task: TaskId;
  on_project: ProjectId;
  on_task: TaskId;
}

interface TaskAfterAddedBody extends TaskOrder {
  type: typeof LANE_EVENT.taskAfterAdded;
}

interface TaskAfterRemovedBody extends TaskOrder {
  type: typeof LANE_EVENT.taskAfterRemoved;
}

const HandoffSchema = z.object({
  summary: z.string(),
  next: z.string(),
  traps: z.array(z.string()),
  open_questions: z.array(z.string()),
});

export type Handoff = z.infer<typeof HandoffSchema>;

interface HandoffWrittenBody extends EventLane, Handoff {
  type: typeof LANE_EVENT.handoffWritten;
}

interface DecisionMadeBody extends EventLane {
  type: typeof LANE_EVENT.decisionMade;
  text: string;
  phase?: number;
}

interface LaneClosedBody extends EventLane {
  type: typeof LANE_EVENT.laneClosed;
  reason: string;
}

export type LaneEventBody =
  | LaneOpenedBody
  | PhasePlannedBody
  | PhaseStartedBody
  | PhaseFinishedBody
  | PhaseSkippedBody
  | TaskAddedBody
  | TaskAfterAddedBody
  | TaskAfterRemovedBody
  | HandoffWrittenBody
  | DecisionMadeBody
  | LaneClosedBody;

export type LaneEvent = LaneEventBody & { id: string; at: string };

export type OpenedLane = Omit<LaneOpenedBody, "type">;

export type PlannedPhase = Omit<PhasePlannedBody, "type">;

export type FinishedPhase = Omit<PhaseFinishedBody, "type">;

export type SkippedPhase = Omit<PhaseSkippedBody, "type">;

export type AddedTask = Omit<TaskAddedBody, "type">;

export type WrittenHandoff = Omit<HandoffWrittenBody, "type">;

export type MadeDecision = Omit<DecisionMadeBody, "type">;

export type ClosedLane = Omit<LaneClosedBody, "type">;

export function laneClosed(closed: ClosedLane): LaneEventBody {
  const { organization, lane, reason } = closed;
  return { type: LANE_EVENT.laneClosed, organization, lane, reason };
}

export function laneOpened(opened: OpenedLane): LaneEventBody {
  const { organization, lane, goal } = opened;
  return { type: LANE_EVENT.laneOpened, organization, lane, goal };
}

export function phasePlanned(planned: PlannedPhase): LaneEventBody {
  const { organization, lane, phase, name, done_when } = planned;
  return { type: LANE_EVENT.phasePlanned, organization, lane, phase, name, done_when };
}

export function phaseStarted(started: EventPhase): LaneEventBody {
  const { organization, lane, phase } = started;
  return { type: LANE_EVENT.phaseStarted, organization, lane, phase };
}

export function phaseFinished(finished: FinishedPhase): LaneEventBody {
  const { organization, lane, phase, evidence } = finished;
  return { type: LANE_EVENT.phaseFinished, organization, lane, phase, evidence };
}

export function phaseSkipped(skipped: SkippedPhase): LaneEventBody {
  const { organization, lane, phase, reason } = skipped;
  return { type: LANE_EVENT.phaseSkipped, organization, lane, phase, reason };
}

export function taskAdded(added: AddedTask): LaneEventBody {
  const { organization, lane, phase, project, task } = added;
  return { type: LANE_EVENT.taskAdded, organization, lane, phase, project, task };
}

export function taskAfterAdded(order: TaskOrder): LaneEventBody {
  const { organization, lane, project, task, on_project, on_task } = order;
  return {
    type: LANE_EVENT.taskAfterAdded,
    organization,
    lane,
    project,
    task,
    on_project,
    on_task,
  };
}

export function taskAfterRemoved(order: TaskOrder): LaneEventBody {
  const { organization, lane, project, task, on_project, on_task } = order;
  return {
    type: LANE_EVENT.taskAfterRemoved,
    organization,
    lane,
    project,
    task,
    on_project,
    on_task,
  };
}

export function handoffWritten(written: WrittenHandoff): LaneEventBody {
  const { organization, lane, summary, next, traps, open_questions } = written;
  return {
    type: LANE_EVENT.handoffWritten,
    organization,
    lane,
    summary,
    next,
    traps,
    open_questions,
  };
}

export function decisionMade(made: MadeDecision): LaneEventBody {
  const { organization, lane, text, phase } = made;
  const body = { type: LANE_EVENT.decisionMade, organization, lane, text };
  return phase === undefined ? body : { ...body, phase };
}

export const PHASE_STATE = {
  planned: "planned",
  started: "started",
  finished: "finished",
  skipped: "skipped",
} as const;

export type PhaseState = (typeof PHASE_STATE)[keyof typeof PHASE_STATE];

export const LANE_TASK_STATE = {
  notStarted: "not_started",
  started: "started",
  closed: "closed",
} as const;

const LaneTaskProgressSchema = z.enum([
  "not_started",
  "waiting",
  "working",
  "asking",
  "pr_open",
  "merged",
  "closed",
]);

const LaneTaskAfterSchema = z.looseObject({ project: z.string(), task: z.string() });

const LaneTaskSchema = z.looseObject({
  project: z.string(),
  project_name: z.string(),
  task: z.string(),
  state: z.enum(LANE_TASK_STATE),
  progress: LaneTaskProgressSchema,
  after: z.array(LaneTaskAfterSchema),
  title: z.string().nullable().exactOptional(),
  url: z.string().nullable().exactOptional(),
});

const PhaseSchema = z.looseObject({
  phase: z.number(),
  name: z.string(),
  done_when: z.string(),
  state: z.enum(PHASE_STATE),
  evidence: z.string().nullable(),
  skip_reason: z.string().nullable().exactOptional(),
  tasks: z.array(LaneTaskSchema),
});

const DECISION_LEVEL = { lane: "lane", phase: "phase", task: "task" } as const;

const LaneDecisionSchema = z.looseObject({
  at: z.iso.datetime({ offset: true }),
  text: z.string(),
  level: z.enum(DECISION_LEVEL),
  phase: z.number().nullable().exactOptional(),
  project: z.string().nullable().exactOptional(),
  task: z.string().nullable().exactOptional(),
});

export type LaneDecision = z.infer<typeof LaneDecisionSchema>;

export const LaneSchema = z.looseObject({
  organization: z.string(),
  id: z.string(),
  goal: z.string(),
  opened_at: z.iso.datetime({ offset: true }),
  closed_at: z.iso.datetime({ offset: true }).nullable().exactOptional(),
  close_reason: z.string().nullable().exactOptional(),
  phases: z.array(PhaseSchema),
  decisions: z.array(LaneDecisionSchema),
});

export type Lane = z.infer<typeof LaneSchema>;

const PhaseSummarySchema = z.looseObject({
  phase: z.number(),
  name: z.string(),
  state: z.enum(PHASE_STATE),
});

const LaneSummarySchema = z.looseObject({
  lane: z.string(),
  goal: z.string(),
  opened_at: z.iso.datetime({ offset: true }),
  last_event_at: z.iso.datetime({ offset: true }),
  closed_at: z.iso.datetime({ offset: true }).nullable().exactOptional(),
  close_reason: z.string().nullable().exactOptional(),
  phases: z.array(PhaseSummarySchema),
});

export const LaneSummariesSchema = z.array(LaneSummarySchema);

export type LaneSummary = z.infer<typeof LaneSummarySchema>;

export function openLanes(summaries: LaneSummary[]): LaneSummary[] {
  return summaries.filter((summary) => !isClosed(summary));
}

function isClosed(lane: { closed_at?: string | null }): boolean {
  return lane.closed_at !== undefined && lane.closed_at !== null;
}

export function assertLaneOpen(lane: Lane): void {
  if (!isClosed(lane)) return;
  throw laneClosedError({ lane: lane.id, reason: lane.close_reason ?? "" });
}

export type LaneTask = z.infer<typeof LaneTaskSchema>;

export type Phase = z.infer<typeof PhaseSchema>;

export interface FoldedLane extends Lane {
  handoff: Handoff | null;
}

export function nextPhase(lane: Lane): number {
  const last = lane.phases.at(-1);
  return last === undefined ? 1 : last.phase + 1;
}

export function openPhase(lane: Lane, phase: number): Phase {
  const found = lane.phases.find((one) => one.phase === phase);
  if (found === undefined) throw noPhaseError(lane.id, phase);
  if (found.state === PHASE_STATE.finished) throw phaseFinishedError(lane.id, phase);
  return found;
}

export interface TaskRef {
  project: ProjectId;
  task: TaskId;
}

export interface WaitedTask {
  projectName: string;
  task: string;
}

export function findWaitedTask(lane: Lane, ref: TaskRef): WaitedTask | null {
  const tasks = lane.phases.flatMap((phase) => phase.tasks);
  const waiting = tasks.find((one) => one.project === ref.project && one.task === ref.task);
  if (waiting === undefined) return null;
  const open = waiting.after.flatMap((after) => {
    const found = tasks.find((one) => one.project === after.project && one.task === after.task);
    return found === undefined || found.state === LANE_TASK_STATE.closed ? [] : [found];
  });
  const first = open[0];
  return first === undefined ? null : { projectName: first.project_name, task: first.task };
}

export function laneProjects(lane: Lane, projects: TenportProject[]): TenportProject[] {
  const ids = new Set(lane.phases.flatMap((phase) => phase.tasks.map((task) => task.project)));
  return [...ids].map((id) => {
    const found = projects.find((project) => project.id === id);
    if (found === undefined) throw unknownLaneProjectError(id);
    return found;
  });
}

const StoredLaneEventSchema = z.looseObject({ position: z.number(), type: z.string() });

export const StoredLaneEventsSchema = z.array(StoredLaneEventSchema);

export type StoredLaneEvent = z.infer<typeof StoredLaneEventSchema>;

const HandoffWrittenSchema = HandoffSchema.extend({
  type: z.literal(LANE_EVENT.handoffWritten),
});

export function lastHandoff(events: StoredLaneEvent[]): Handoff | null {
  const handoffs = events.flatMap((event) => {
    const parsed = HandoffWrittenSchema.safeParse(event);
    return parsed.success ? [parsed.data] : [];
  });
  const last = handoffs.at(-1);
  if (last === undefined) return null;
  const { summary, next, traps, open_questions } = last;
  return { summary, next, traps, open_questions };
}

const SESSION_ENDED_SUMMARY = "Written by Tenbox: the session ended with no handoff.";
const SESSION_ENDED_NEXT = "Read the events above and ask the user";

const ENDED_SESSION_EVENT_TYPES: string[] = [
  LANE_EVENT.phasePlanned,
  LANE_EVENT.phaseStarted,
  LANE_EVENT.phaseFinished,
  LANE_EVENT.phaseSkipped,
  LANE_EVENT.taskAdded,
];

function eventsAfterLastHandoff(events: StoredLaneEvent[]): StoredLaneEvent[] {
  const lastIndex = events.findLastIndex((event) => event.type === LANE_EVENT.handoffWritten);
  return events
    .slice(lastIndex + 1)
    .filter((event) => ENDED_SESSION_EVENT_TYPES.includes(event.type));
}

export function endedSessionHandoff(events: StoredLaneEvent[]): Handoff | null {
  if (events.some((event) => event.type === LANE_EVENT.laneClosed)) return null;
  const missed = eventsAfterLastHandoff(events);
  if (missed.length === 0) return null;
  const lines = missed.map((event) => `- ${eventText(event)}`);
  const summary = [SESSION_ENDED_SUMMARY, "Events since the last handoff:", ...lines].join("\n");
  return { summary, next: SESSION_ENDED_NEXT, traps: [], open_questions: [] };
}

function eventText(event: StoredLaneEvent): string {
  const { phase, name, evidence, reason, task } = event;
  if (event.type === LANE_EVENT.phasePlanned) return `Phase ${phase} planned: ${name}`;
  if (event.type === LANE_EVENT.phaseStarted) return `Phase ${phase} started`;
  if (event.type === LANE_EVENT.phaseFinished) return `Phase ${phase} finished: ${evidence}`;
  if (event.type === LANE_EVENT.phaseSkipped) return `Phase ${phase} skipped: ${reason}`;
  return `Task ${task} added to phase ${phase}`;
}

function lanesDir(tenboxHome: string): string {
  return path.join(tenboxHome, "lanes");
}

export function laneDir(tenboxHome: string, lane: EventLane): string {
  return path.join(lanesDir(tenboxHome), lane.organization, lane.lane);
}

export function laneOfDir(tenboxHome: string, dir: string): EventLane | null {
  const name = path.basename(dir);
  const organizationDir = path.dirname(dir);
  if (path.dirname(organizationDir) !== lanesDir(tenboxHome) || !isLaneId(name)) return null;
  return { organization: path.basename(organizationDir), lane: laneId(name) };
}

export function laneCloneDir(laneDir: string, projectName: string): string {
  return path.join(laneDir, projectName);
}

export const LANE_CLONE_STATE = { cloned: "cloned", pulled: "pulled" } as const;

type LaneCloneState = (typeof LANE_CLONE_STATE)[keyof typeof LANE_CLONE_STATE];

export interface LaneClone {
  project: ProjectId;
  repo: string;
  dir: string;
  state: LaneCloneState;
}
