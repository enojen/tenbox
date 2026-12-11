import { newEventId, projectId, type TaskId, taskId } from "../../domain/ids.ts";
import {
  type AddedTask,
  type EventLane,
  type EventPhase,
  endedSessionHandoff,
  type FinishedPhase,
  type FoldedLane,
  handoffWritten,
  LANE_CLONE_STATE,
  type LaneClone,
  type LaneEvent,
  type LaneEventBody,
  type LaneSummary,
  laneCloneDir,
  laneDir,
  laneOpened,
  laneProjects,
  lastHandoff,
  nextPhase,
  type OpenedLane,
  openPhase,
  type PlannedPhase,
  phaseFinished,
  phasePlanned,
  phaseSkipped,
  phaseStarted,
  type SkippedPhase,
  taskAdded,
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
  get,
  list,
  ensureClones,
  planPhase,
  startPhase,
  finishPhase,
  skipPhase,
  newTask,
  addTask,
  writeHandoff,
  writeEndedSessionHandoff,
};

async function open(opened: OpenedLane): Promise<string> {
  await send(laneOpened(opened));
  const dir = laneDir(env().tenboxHome, opened);
  await files.mkdir(dir);
  return dir;
}

async function list(organization: string): Promise<LaneSummary[]> {
  return await tenport.listLanes(organization);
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

async function writeHandoff(written: WrittenHandoff): Promise<void> {
  await send(handoffWritten(written));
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
