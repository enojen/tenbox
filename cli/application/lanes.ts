import { newEventId, projectId, type TaskId, taskId } from "../../domain/ids.ts";
import {
  type AddedTask,
  assertLaneOpen,
  type ClosedLane,
  decisionMade,
  type EventLane,
  type EventPhase,
  endedSessionHandoff,
  type FinishedPhase,
  handoffWritten,
  LANE_CLONE_STATE,
  type Lane,
  type LaneClone,
  type LaneEvent,
  type LaneEventBody,
  type LaneProject,
  type LaneSummary,
  laneCloneDir,
  laneClosed,
  laneDir,
  laneOpened,
  type MadeDecision,
  type NewPhase,
  type OpenedLane,
  openLanes,
  organizationOf,
  type PlannedPhase,
  phaseFinished,
  phaseSkipped,
  phaseStarted,
  type SkippedPhase,
  type TaskOrder,
  type WrittenHandoff,
} from "../../domain/lanes.ts";
import { env } from "../infra/env.ts";
import { files } from "../infra/files.ts";
import { gh } from "../infra/gh.ts";
import { git } from "../infra/git.ts";
import { tenport } from "../infra/tenport.ts";

export const lanes = {
  open,
  close,
  get,
  list,
  ensureClones,
  planPhase,
  startPhase,
  finishPhase,
  skipPhase,
  newTask,
  addTask,
  orderTask,
  writeHandoff,
  writeEndedSessionHandoff,
  writeDecision,
};

interface LaneOpening {
  organization: string;
  dir: string;
}

async function open(opened: OpenedLane): Promise<LaneOpening> {
  await send(laneOpened(opened));
  const { organization } = await tenport.getLane(opened);
  const dir = laneDir(env().tenboxHome, { organization, lane: opened.lane });
  await files.mkdir(dir);
  return { organization, dir };
}

async function close(closed: ClosedLane): Promise<void> {
  await send(laneClosed(closed));
}

interface LaneListing {
  organization?: string;
  all: boolean;
}

async function list(listing: LaneListing): Promise<LaneSummary[]> {
  const summaries = await tenport.listLanes(listing.organization);
  return listing.all ? summaries : openLanes(summaries);
}

async function get(lane: EventLane): Promise<Lane> {
  return await tenport.getLane(lane);
}

interface LaneClones {
  organization: string;
  dir: string;
  clones: LaneClone[];
}

async function ensureClones(lane: EventLane): Promise<LaneClones> {
  const found = await tenport.getLane(lane);
  assertLaneOpen(found);
  const { organization } = found;
  const dir = laneDir(env().tenboxHome, { organization, lane: lane.lane });
  await files.mkdir(dir);
  const clones = await Promise.all(found.projects.map((project) => ensureClone(dir, project)));
  return { organization, dir, clones };
}

async function ensureClone(dir: string, project: LaneProject): Promise<LaneClone> {
  const { repo } = project;
  const clone = laneCloneDir(dir, project.name);
  const base = { project: projectId(project.id), repo, dir: clone };
  const exists = await files.isDir(clone);
  if (exists) {
    await git.pullCurrentBranch(clone);
    return { ...base, state: LANE_CLONE_STATE.pulled };
  }
  await gh.cloneRepo({ repo, dir: clone });
  return { ...base, state: LANE_CLONE_STATE.cloned };
}

async function planPhase(plan: NewPhase): Promise<PlannedPhase> {
  return await tenport.planPhase(plan);
}

async function startPhase(started: EventPhase): Promise<void> {
  await send(phaseStarted(started));
}

async function finishPhase(finished: FinishedPhase): Promise<void> {
  await send(phaseFinished(finished));
}

async function skipPhase(skipped: SkippedPhase): Promise<void> {
  await send(phaseSkipped(skipped));
}

interface LaneTaskPlan extends EventPhase {
  projectName: string;
  title: string;
  description: string;
}

interface OpenedLaneTask extends AddedTask {
  url: string | null;
}

async function newTask(plan: LaneTaskPlan): Promise<OpenedLaneTask> {
  const added = await tenport.addLaneTask(plan);
  const { lane, phase } = plan;
  const project = projectId(added.project);
  const url = added.url ?? null;
  return { ...organizationOf(plan), lane, phase, project, task: taskId(added.task), url };
}

interface ExistingTaskPlan extends EventPhase {
  projectName: string;
  task: TaskId;
}

async function addTask(plan: ExistingTaskPlan): Promise<AddedTask> {
  const added = await tenport.addLaneTask(plan);
  const { lane, phase, task } = plan;
  return { ...organizationOf(plan), lane, phase, project: projectId(added.project), task };
}

interface TaskOrderPlan extends EventLane {
  projectName: string;
  task: TaskId;
  onProjectName: string;
  onTask: TaskId;
  removed: boolean;
}

async function orderTask(plan: TaskOrderPlan): Promise<TaskOrder> {
  const ordered = await tenport.orderLaneTasks(plan);
  const { lane, task, onTask } = plan;
  const project = projectId(ordered.project);
  const on_project = projectId(ordered.on_project);
  return { ...organizationOf(plan), lane, project, task, on_project, on_task: onTask };
}

async function writeHandoff(written: WrittenHandoff): Promise<void> {
  await send(handoffWritten(written));
}

async function writeDecision(made: MadeDecision): Promise<void> {
  await tenport.getLane(made);
  await send(decisionMade(made));
}

async function writeEndedSessionHandoff(lane: EventLane): Promise<void> {
  const events = await tenport.listLaneEvents({ lane, after: null });
  const handoff = endedSessionHandoff(events);
  if (handoff === null) return;
  await writeHandoff({ ...lane, ...handoff });
}

async function send(body: LaneEventBody): Promise<void> {
  const event: LaneEvent = { id: newEventId(), at: new Date().toISOString(), ...body };
  await tenport.sendLaneEvents([event]);
}
