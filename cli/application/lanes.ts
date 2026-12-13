import { taskWaitingError } from "../../domain/errors/tasks.ts";
import {
  laneId,
  newEventId,
  type ProjectId,
  projectId,
  type TaskId,
  taskId,
} from "../../domain/ids.ts";
import {
  type AddedTask,
  assertLaneOpen,
  type ClosedLane,
  decisionMade,
  type EventLane,
  type EventPhase,
  endedSessionHandoff,
  type FinishedPhase,
  type FoldedLane,
  findWaitedTask,
  handoffWritten,
  LANE_CLONE_STATE,
  type LaneClone,
  type LaneEvent,
  type LaneEventBody,
  type LaneSummary,
  laneCloneDir,
  laneClosed,
  laneDir,
  laneOpened,
  laneProjects,
  lastHandoff,
  type MadeDecision,
  nextPhase,
  type OpenedLane,
  openLanes,
  openPhase,
  type PlannedPhase,
  phaseFinished,
  phasePlanned,
  phaseSkipped,
  phaseStarted,
  type SkippedPhase,
  type TaskOrder,
  taskAdded,
  taskAfterAdded,
  taskAfterRemoved,
  type WaitedTask,
  type WrittenHandoff,
} from "../../domain/lanes.ts";
import { projectIdOfName, type TenportProject } from "../../domain/projects.ts";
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
  assertNotWaiting,
  writeHandoff,
  writeEndedSessionHandoff,
  writeDecision,
};

async function open(opened: OpenedLane): Promise<string> {
  await send(laneOpened(opened));
  const dir = laneDir(env().tenboxHome, opened);
  await files.mkdir(dir);
  return dir;
}

async function close(closed: ClosedLane): Promise<void> {
  await send(laneClosed(closed));
}

interface LaneListing {
  organization: string;
  all: boolean;
}

async function list(listing: LaneListing): Promise<LaneSummary[]> {
  const summaries = await tenport.listLanes(listing.organization);
  return listing.all ? summaries : openLanes(summaries);
}

async function get(lane: EventLane): Promise<FoldedLane> {
  const [found, events] = await Promise.all([
    tenport.getLane(lane),
    tenport.listLaneEvents({ lane, after: null }),
  ]);
  return { ...found, handoff: lastHandoff(events) };
}

interface LaneClones {
  dir: string;
  clones: LaneClone[];
}

async function ensureClones(lane: EventLane): Promise<LaneClones> {
  const [found, projects] = await Promise.all([tenport.getLane(lane), tenport.listProjects()]);
  assertLaneOpen(found);
  const dir = laneDir(env().tenboxHome, lane);
  await files.mkdir(dir);
  const clones = await Promise.all(
    laneProjects(found, projects).map((project) => ensureClone(dir, project)),
  );
  return { dir, clones };
}

async function ensureClone(dir: string, project: TenportProject): Promise<LaneClone> {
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

interface PhasePlan extends EventLane {
  name: string;
  done_when: string;
}

async function planPhase(plan: PhasePlan): Promise<PlannedPhase> {
  const { organization, lane, name, done_when } = plan;
  const found = await tenport.getLane(plan);
  const planned = { organization, lane, phase: nextPhase(found), name, done_when };
  await send(phasePlanned(planned));
  return planned;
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

interface NewLaneTask extends AddedTask {
  url: string;
}

async function newTask(plan: LaneTaskPlan): Promise<NewLaneTask> {
  const { organization, lane, phase, projectName, title, description } = plan;
  const found = await tenport.getLane(plan);
  openPhase(found, phase);
  const projects = await tenport.listProjects();
  const project = projectIdOfName({ projects, organization, name: projectName });
  const created = await tenport.createTask({ project, title, description });
  const added = { organization, lane, phase, project, task: taskId(created.id) };
  await send(taskAdded(added));
  return { ...added, url: created.url };
}

interface ExistingTaskPlan extends EventPhase {
  projectName: string;
  task: TaskId;
}

async function addTask(plan: ExistingTaskPlan): Promise<AddedTask> {
  const { organization, lane, phase, projectName, task } = plan;
  const found = await tenport.getLane(plan);
  openPhase(found, phase);
  const projects = await tenport.listProjects();
  const project = projectIdOfName({ projects, organization, name: projectName });
  const added = { organization, lane, phase, project, task };
  await send(taskAdded(added));
  return added;
}

interface TaskOrderPlan extends EventLane {
  projectName: string;
  task: TaskId;
  onProjectName: string;
  onTask: TaskId;
  removed: boolean;
}

async function orderTask(plan: TaskOrderPlan): Promise<TaskOrder> {
  const { organization, lane, projectName, task, onProjectName, onTask, removed } = plan;
  const projects = await tenport.listProjects();
  const project = projectIdOfName({ projects, organization, name: projectName });
  const on_project = projectIdOfName({ projects, organization, name: onProjectName });
  const order = { organization, lane, project, task, on_project, on_task: onTask };
  await send(removed ? taskAfterRemoved(order) : taskAfterAdded(order));
  return order;
}

interface WaitingCheck {
  project: ProjectId;
  task: TaskId;
}

async function assertNotWaiting(check: WaitingCheck): Promise<void> {
  const me = await tenport.getMe();
  const waited = await Promise.all(
    me.organizations.map((organization) => findWaitedInOrganization(check, organization.id)),
  );
  const first = waited.find((one) => one !== null);
  if (first === undefined || first === null) return;
  throw taskWaitingError(check.task, `${first.projectName}/${first.task}`);
}

async function findWaitedInOrganization(
  check: WaitingCheck,
  organization: string,
): Promise<WaitedTask | null> {
  const summaries = await tenport.listLanes(organization);
  const found = await Promise.all(
    summaries.map((summary) => tenport.getLane({ organization, lane: laneId(summary.lane) })),
  );
  const waited = found.map((lane) => findWaitedTask(lane, check));
  return waited.find((one) => one !== null) ?? null;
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
