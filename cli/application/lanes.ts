import { newEventId, taskId } from "../../domain/ids.ts";
import {
  type AddedTask,
  type EventLane,
  type EventPhase,
  type FinishedPhase,
  type FoldedLane,
  handoffWritten,
  type LaneEvent,
  type LaneEventBody,
  laneDir,
  laneOpened,
  lastHandoff,
  nextPhase,
  type OpenedLane,
  openPhase,
  type PlannedPhase,
  phaseFinished,
  phasePlanned,
  phaseStarted,
  taskAdded,
  type WrittenHandoff,
} from "../../domain/lanes.ts";
import { projectIdOfName } from "../../domain/projects.ts";
import { env } from "../infra/env.ts";
import { files } from "../infra/files.ts";
import { tenport } from "../infra/tenport.ts";

export const lanes = { open, get, planPhase, startPhase, finishPhase, addTask, writeHandoff };

async function open(opened: OpenedLane): Promise<string> {
  await send(laneOpened(opened));
  const dir = laneDir(env().tenboxHome, opened.lane);
  await files.mkdir(dir);
  return dir;
}

async function get(lane: EventLane): Promise<FoldedLane> {
  const [found, events] = await Promise.all([
    tenport.getLane(lane),
    tenport.listLaneEvents({ lane, after: null }),
  ]);
  return { ...found, handoff: lastHandoff(events) };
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

interface LaneTaskPlan extends EventPhase {
  projectName: string;
  title: string;
  description: string;
}

interface NewLaneTask extends AddedTask {
  url: string;
}

async function addTask(plan: LaneTaskPlan): Promise<NewLaneTask> {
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

async function writeHandoff(written: WrittenHandoff): Promise<void> {
  await send(handoffWritten(written));
}

async function send(body: LaneEventBody): Promise<void> {
  const event: LaneEvent = { id: newEventId(), at: new Date().toISOString(), ...body };
  await tenport.sendLaneEvents([event]);
}
