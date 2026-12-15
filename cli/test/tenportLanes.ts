import { LANE_TASK_STATE, PHASE_STATE } from "../../domain/lanes.ts";
import { objects } from "../../domain/utils.ts";

const HTTP_OK = 200;
const HTTP_CREATED = 201;
const HTTP_NOT_FOUND = 404;
const HTTP_CONFLICT = 409;
const PHASE_NUMBER_OFFSET = 1;

export const ORGANIZATION = "o-k3x9qa";
const PROJECT_NAME = "demo";
export const PROJECT_ID = "k7f3qa";
const PROJECT_REPO = `enojen/${PROJECT_NAME}`;
const LANE_OPENED_AT = "2026-12-08T09:00:00Z";
const EVENT_TYPE_PREFIX = "lane.";

interface FakeLaneTask {
  project: string;
  project_name: string;
  task: string;
  state: string;
  progress: string;
  after: { project: string; task: string }[];
  title: string | null;
  url: string | null;
}

interface FakePhase {
  phase: number;
  name: string;
  done_when: string;
  state: string;
  evidence: string | null;
  skip_reason?: string;
  tasks: FakeLaneTask[];
}

interface FakeDecision {
  at: string;
  text: string;
  level: string;
  phase: number | null;
  project: string | null;
  task: string | null;
  source: string;
}

interface FakeLaneProject {
  id: string;
  name: string;
  repo: string;
}

interface FakeLane {
  organization: string;
  id: string;
  goal: string;
  opened_at: string;
  phases: FakePhase[];
  decisions: FakeDecision[];
  handoff: Record<string, unknown> | null;
  projects: FakeLaneProject[];
  closed_at?: string;
  close_reason?: string;
}

interface MyOrganization {
  id: string;
  name: string;
  role: string;
}

export interface FakeLanes {
  organizations: MyOrganization[];
  lanes: FakeLane[];
  events: Record<string, unknown>[];
  createdTasks: number;
  plannedPhases: { path: string; body: Record<string, unknown> }[];
}

export function newFakeLanes(): FakeLanes {
  return {
    organizations: [{ id: ORGANIZATION, name: "tenzel", role: "admin" }],
    lanes: [],
    events: [],
    createdTasks: 0,
    plannedPhases: [],
  };
}

export interface LaneRequest {
  method: string;
  path: string;
  query: string;
  body: unknown;
}

function isLaneEventsRequest(request: LaneRequest): boolean {
  const events = Array.isArray(request.body) ? request.body : [];
  return (
    request.path === "/events" &&
    events.some((event) => objects.isRecord(event) && isLaneType(event.type))
  );
}

function isLaneType(type: unknown): boolean {
  return typeof type === "string" && type.startsWith(EVENT_TYPE_PREFIX);
}

export function answerLanes(fake: FakeLanes, request: LaneRequest): Response | null {
  const { method, path } = request;
  if (method === "GET" && path === "/me") return Response.json(me(fake));
  if (method === "GET" && path === "/projects") return Response.json(projects());
  if (method === "POST" && path === "/tasks") return createTask(fake);
  if (method === "POST" && path.endsWith("/phases")) return planPhaseRequest(fake, request);
  if (isLaneEventsRequest(request)) return recordLaneEvents(fake, request.body);
  if (method === "GET" && path === "/lanes") return listLanes(fake, request);
  if (method === "GET" && path.startsWith("/lanes/")) return readLane(fake, request);
  return null;
}

function me(fake: FakeLanes): unknown {
  return { id: "u-k3x9qa", name: "tester", github: "tester", organizations: fake.organizations };
}

function projects(): unknown[] {
  const repo = PROJECT_REPO;
  return [{ id: PROJECT_ID, organization: ORGANIZATION, name: PROJECT_NAME, repo }];
}

function createTask(fake: FakeLanes): Response {
  fake.createdTasks += 1;
  const id = `T-${fake.createdTasks}`;
  const url = `https://github.com/enojen/${PROJECT_NAME}/issues/${fake.createdTasks}`;
  return Response.json({ id, url }, { status: HTTP_CREATED });
}

function recordLaneEvents(fake: FakeLanes, body: unknown): Response {
  const events = Array.isArray(body) ? body.filter(objects.isRecord) : [];
  for (const event of events) {
    const refusal = applyLaneEvent(fake, event);
    if (refusal !== null) return conflict(`the event ${String(event.id)} is refused: ${refusal}`);
    fake.events.push(event);
  }
  return Response.json({ stored: events.length, skipped: 0 });
}

function applyLaneEvent(fake: FakeLanes, event: Record<string, unknown>): string | null {
  if (event.type === "lane.opened") return openLane(fake, event);
  const lane = fake.lanes.find(
    (one) => one.organization === event.organization && one.id === event.lane,
  );
  if (lane === undefined) return "the organization has no such lane";
  if (lane.closed_at !== undefined) return "the lane is closed";
  return applyToLane(lane, event);
}

function openLane(fake: FakeLanes, event: Record<string, unknown>): string | null {
  if (fake.lanes.some((one) => one.id === event.lane)) return "the lane exists already";
  fake.lanes.push({
    organization: String(event.organization),
    id: String(event.lane),
    goal: String(event.goal),
    opened_at: LANE_OPENED_AT,
    phases: [],
    decisions: [],
    handoff: null,
    projects: [],
  });
  return null;
}

function applyToLane(lane: FakeLane, event: Record<string, unknown>): string | null {
  const phase = lane.phases.find((one) => one.phase === event.phase);
  if (event.type === "lane.phase_started")
    return movePhase(phase, PHASE_STATE.planned, PHASE_STATE.started);
  if (event.type === "lane.phase_finished") return finishPhase(phase, event);
  if (event.type === "lane.phase_skipped") return skipPhase(phase, event);
  if (event.type === "lane.task_added") return addTask({ lane, phase, event });
  if (event.type === "lane.task_after_added") return addAfter(lane, event);
  if (event.type === "lane.task_after_removed") return removeAfter(lane, event);
  if (event.type === "lane.decision_made") return addDecision(lane, event);
  if (event.type === "lane.handoff_written") return writeHandoff(lane, event);
  if (event.type === "lane.closed") return closeLane(lane, event);
  return null;
}

function writeHandoff(lane: FakeLane, event: Record<string, unknown>): string | null {
  const { summary, next, traps, open_questions } = event;
  lane.handoff = { summary, next, traps, open_questions };
  return null;
}

function closeLane(lane: FakeLane, event: Record<string, unknown>): string | null {
  const open = lane.phases.some(
    (phase) => phase.state === PHASE_STATE.planned || phase.state === PHASE_STATE.started,
  );
  if (open) return "a phase of the lane is planned or started";
  lane.closed_at = String(event.at);
  lane.close_reason = String(event.reason);
  return null;
}

function addDecision(lane: FakeLane, event: Record<string, unknown>): string | null {
  const phase = typeof event.phase === "number" ? event.phase : null;
  lane.decisions.push({
    at: String(event.at),
    text: String(event.text),
    level: phase === null ? "lane" : "phase",
    phase,
    project: null,
    task: null,
    source: "lane.decision_made",
  });
  return null;
}

function planPhaseRequest(fake: FakeLanes, request: LaneRequest): Response {
  const body = objects.isRecord(request.body) ? request.body : {};
  const lane = fake.lanes.find(
    (one) => one.organization === body.organization && request.path === `/lanes/${one.id}/phases`,
  );
  if (lane === undefined)
    return Response.json({ detail: "no such lane" }, { status: HTTP_NOT_FOUND });
  if (lane.closed_at !== undefined)
    return Response.json({ detail: "the lane is closed" }, { status: HTTP_CONFLICT });
  const phase = lane.phases.length + PHASE_NUMBER_OFFSET;
  lane.phases.push({
    phase,
    name: String(body.name),
    done_when: String(body.done_when),
    state: PHASE_STATE.planned,
    evidence: null,
    tasks: [],
  });
  fake.plannedPhases.push({ path: request.path, body });
  fake.events.push({ type: "lane.phase_planned", ...body, lane: lane.id, phase });
  return Response.json({ ...body, lane: lane.id, phase }, { status: HTTP_CREATED });
}

function movePhase(phase: FakePhase | undefined, from: string, to: string): string | null {
  if (phase === undefined || phase.state !== from) return `the phase is not ${from}`;
  phase.state = to;
  return null;
}

function finishPhase(phase: FakePhase | undefined, event: Record<string, unknown>): string | null {
  if (phase?.tasks.some((task) => task.state !== LANE_TASK_STATE.closed))
    return "a task of the phase is not closed";
  const refusal = movePhase(phase, PHASE_STATE.started, PHASE_STATE.finished);
  if (refusal === null && phase !== undefined) phase.evidence = String(event.evidence);
  return refusal;
}

function skipPhase(phase: FakePhase | undefined, event: Record<string, unknown>): string | null {
  if (phase === undefined || phase.state === PHASE_STATE.finished) return "the phase is finished";
  phase.state = PHASE_STATE.skipped;
  phase.skip_reason = String(event.reason);
  return null;
}

interface TaskAddition {
  lane: FakeLane;
  phase: FakePhase | undefined;
  event: Record<string, unknown>;
}

function addTask(addition: TaskAddition): string | null {
  const { lane, phase, event } = addition;
  if (phase === undefined) return "the lane has no such phase";
  if (phase.state === PHASE_STATE.finished) return "the phase is finished";
  const inLane = lane.phases.some((one) => one.tasks.some((task) => task.task === event.task));
  if (inLane) return "the task is in a lane already";
  phase.tasks.push({
    project: String(event.project),
    project_name: PROJECT_NAME,
    task: String(event.task),
    state: LANE_TASK_STATE.notStarted,
    progress: "not_started",
    after: [],
    title: null,
    url: null,
  });
  const listed = lane.projects.some((one) => one.id === event.project);
  if (!listed)
    lane.projects.push({ id: String(event.project), name: PROJECT_NAME, repo: PROJECT_REPO });
  return null;
}

function findLaneTask(lane: FakeLane, project: unknown, task: unknown): FakeLaneTask | undefined {
  const tasks = lane.phases.flatMap((phase) => phase.tasks);
  return tasks.find((one) => one.project === project && one.task === task);
}

function addAfter(lane: FakeLane, event: Record<string, unknown>): string | null {
  const waiting = findLaneTask(lane, event.project, event.task);
  const waited = findLaneTask(lane, event.on_project, event.on_task);
  if (waiting === undefined || waited === undefined) return "the task is not in the lane";
  const exists = waiting.after.some(
    (one) => one.project === event.on_project && one.task === event.on_task,
  );
  if (exists) return "the task waits for it already";
  waiting.after.push({ project: String(event.on_project), task: String(event.on_task) });
  return null;
}

function removeAfter(lane: FakeLane, event: Record<string, unknown>): string | null {
  const waiting = findLaneTask(lane, event.project, event.task);
  const index = waiting?.after.findIndex(
    (one) => one.project === event.on_project && one.task === event.on_task,
  );
  if (waiting === undefined || index === undefined || index < 0)
    return "the task does not wait for it";
  waiting.after.splice(index, 1);
  return null;
}

function readLane(fake: FakeLanes, request: LaneRequest): Response {
  const [, , id, rest] = request.path.split("/");
  const organization = new URLSearchParams(request.query).get("organization");
  const lane = fake.lanes.find((one) => one.id === id && one.organization === organization);
  if (lane === undefined) return new Response(null, { status: HTTP_NOT_FOUND });
  if (rest === "events") return Response.json(laneEvents(fake, lane), { status: HTTP_OK });
  return Response.json(lane);
}

function listLanes(fake: FakeLanes, request: LaneRequest): Response {
  const organization = new URLSearchParams(request.query).get("organization");
  const summaries = fake.lanes
    .filter((lane) => lane.organization === organization)
    .map((lane) => ({
      lane: lane.id,
      goal: lane.goal,
      opened_at: lane.opened_at,
      last_event_at: lastEventAt(fake, lane),
      closed_at: lane.closed_at ?? null,
      close_reason: lane.close_reason ?? null,
      phases: lane.phases.map((one) => ({ phase: one.phase, name: one.name, state: one.state })),
    }));
  return Response.json(summaries);
}

function lastEventAt(fake: FakeLanes, lane: FakeLane): string {
  const last = laneEvents(fake, lane).at(-1);
  const at = objects.isRecord(last) ? last.at : undefined;
  return typeof at === "string" ? at : lane.opened_at;
}

function laneEvents(fake: FakeLanes, lane: FakeLane): unknown[] {
  return fake.events
    .map((event, index): Record<string, unknown> => ({ ...event, position: index + 1 }))
    .filter((event) => event.lane === lane.id && event.organization === lane.organization);
}

function conflict(detail: string): Response {
  const problem = {
    type: "about:blank",
    title: "",
    status: HTTP_CONFLICT,
    detail,
    code: "conflict",
  };
  return Response.json(problem, { status: HTTP_CONFLICT });
}
