import { z } from "zod";
import {
  AGENT_KIND,
  type Agent,
  AgentSchema,
  type WrittenLogin,
  WrittenLoginSchema,
} from "../../domain/agents.ts";
import { gateRefusedError, noTenportError } from "../../domain/errors/events.ts";
import { errorMessage } from "../../domain/errors/index.ts";
import { unexpectedAnswerError } from "../../domain/errors/tools.ts";
import {
  type EventTask,
  type FoldedTask,
  FoldedTaskSchema,
  GateRefusalSchema,
  type LoggedEvent,
  loggedEventOf,
  type PassedGate,
  PassedGateSchema,
  RecordedEventsSchema,
  type StoredEvent,
  StoredEventSchema,
  StoredEventsSchema,
} from "../../domain/events.ts";
import type { TaskId } from "../../domain/ids.ts";
import {
  type EventLane,
  type Lane,
  type LaneEvent,
  LaneSchema,
  LaneSummariesSchema,
  type LaneSummary,
  type NewPhase,
  type PlannedPhase,
  PlannedPhaseSchema,
  type StoredLaneEvent,
  StoredLaneEventsSchema,
} from "../../domain/lanes.ts";
import { type Me, MeSchema } from "../../domain/organizations.ts";
import { type TenportProject, TenportProjectSchema } from "../../domain/projects.ts";
import { type NewReport, type Report, ReportSchema } from "../../domain/reports.ts";
import type { NewRun } from "../../domain/runs.ts";
import { jsons } from "../../domain/utils.ts";
import type { WorktreeHead } from "../../domain/worktrees.ts";
import { env } from "./env.ts";
import {
  failedData,
  failedStatus,
  HTTP_STATUS,
  type HttpAnswer,
  type HttpClient,
  http,
} from "./http.ts";

interface AgentLogin {
  name: string | null;
  credentials: string;
}

const EVENTS_PAGE_LIMIT = 100;

interface EventsPage {
  task: EventTask;
  after: number | null;
}

interface FollowedEvents extends EventsPage {
  signal: AbortSignal;
}

export interface NewPullRequest extends EventTask {
  ready: boolean;
}

export const PULL_REQUEST_STATE = { open: "open", closed: "closed", merged: "merged" } as const;

const PullRequestSchema = z.looseObject({
  number: z.number(),
  url: z.string(),
  draft: z.boolean(),
  state: z.enum(PULL_REQUEST_STATE),
  head_sha: z.string().nullable(),
});

export type PullRequest = z.infer<typeof PullRequestSchema>;

const CommentSchema = z.looseObject({ author: z.string(), date: z.string(), body: z.string() });

export type Comment = z.infer<typeof CommentSchema>;

const TaskSchema = z.looseObject({
  id: z.string(),
  title: z.string(),
  description: z.string().nullable().exactOptional(),
  url: z.string(),
  comments: CommentSchema.array(),
  base: z.string().nullable().exactOptional(),
  in_progress: z.boolean(),
});

type Task = z.infer<typeof TaskSchema>;

const RunSchema = z.looseObject({ name: z.string() });

const StartedStepSchema = z.looseObject({
  step: z.string().nullable(),
  run: z.string().nullable(),
});

type StartedStep = z.infer<typeof StartedStepSchema>;

interface NewLaneTask extends EventLane {
  phase: number;
  projectName: string;
  task?: TaskId;
  title?: string;
  description?: string;
}

const AddedLaneTaskSchema = z.looseObject({
  project: z.string(),
  task: z.string(),
  phase: z.number(),
  url: z.string().nullable().exactOptional(),
});

type AddedLaneTask = z.infer<typeof AddedLaneTaskSchema>;

interface NewTaskOrder extends EventLane {
  projectName: string;
  task: TaskId;
  onProjectName: string;
  onTask: TaskId;
  removed: boolean;
}

const TaskOrderSchema = z.looseObject({
  project: z.string(),
  task: z.string(),
  on_project: z.string(),
  on_task: z.string(),
  removed: z.boolean(),
});

type OrderedTasks = z.infer<typeof TaskOrderSchema>;

interface TaskStateQuery extends EventTask, Partial<WorktreeHead> {
  fullChecks: boolean;
}

export interface TaskHead extends EventTask, WorktreeHead {
  fullChecks: boolean;
}

const GATE_REFUSED = "gate-refused";
const EVENT_REFUSED = "event-refused";
const TASK_IN_PROGRESS = "task-in-progress";
const NO_AGENT = "no-agent";
const ProblemCodeSchema = z.looseObject({ code: z.string(), detail: z.string().optional() });

interface LaneEventsPage {
  lane: EventLane;
  after: number | null;
}

export const tenport = {
  sendEvents,
  isEventRefusal,
  refusalDetail,
  isNoAgent,
  isTaskInProgress,
  startRun,
  startNextStep,
  removeRun,
  openPullRequest,
  findPullRequest,
  getTask,
  listTaskEvents,
  followTaskEvents,
  getTaskState,
  passGate,
  addAgent,
  listAgents,
  writeAgentLogin,
  fileReport,
  getMe,
  listProjects,
  addLaneTask,
  orderLaneTasks,
  sendLaneEvents,
  getLane,
  planPhase,
  listLanes,
  listLaneEvents,
};

async function sendEvents(events: unknown[]): Promise<void> {
  await api().post("events", events, RecordedEventsSchema);
}

function isEventRefusal(error: unknown): boolean {
  return isConflictWithCode(error, EVENT_REFUSED);
}

function refusalDetail(error: unknown): string {
  const problem = ProblemCodeSchema.safeParse(failedData(error));
  return problem.success && problem.data.detail !== undefined
    ? problem.data.detail
    : errorMessage(error);
}

function isTaskInProgress(error: unknown): boolean {
  return isConflictWithCode(error, TASK_IN_PROGRESS);
}

function isNoAgent(error: unknown): boolean {
  const status = failedStatus(error);
  if (status === HTTP_STATUS.notFound) return true;
  return status === HTTP_STATUS.badRequest && hasProblemCode(error, NO_AGENT);
}

function isConflictWithCode(error: unknown, code: string): boolean {
  return failedStatus(error) === HTTP_STATUS.conflict && hasProblemCode(error, code);
}

function hasProblemCode(error: unknown, code: string): boolean {
  const problem = ProblemCodeSchema.safeParse(failedData(error));
  return problem.success && problem.data.code === code;
}

async function listTaskEvents(page: EventsPage): Promise<LoggedEvent[]> {
  const stored = await api().get(eventsPagePath(page), StoredEventsSchema);
  const events = stored.map(loggedEventOf).filter((event) => event !== undefined);
  const last = stored.at(-1);
  if (stored.length < EVENTS_PAGE_LIMIT || last === undefined) return events;
  const rest = await listTaskEvents({ task: page.task, after: last.position });
  return [...events, ...rest];
}

function eventsPagePath(page: EventsPage): string {
  const { task, after } = page;
  const query = new URLSearchParams({ project: task.project, limit: String(EVENTS_PAGE_LIMIT) });
  if (after !== null) query.set("after", String(after));
  return `tasks/${encodeURIComponent(task.task)}/events?${query}`;
}

async function* followTaskEvents(followed: FollowedEvents): AsyncGenerator<StoredEvent> {
  const { task, after, signal } = followed;
  const query = new URLSearchParams({ project: task.project, follow: "true" });
  if (after !== null) query.set("after", String(after));
  const path = `tasks/${encodeURIComponent(task.task)}/events?${query}`;
  for await (const data of api().stream(path, signal)) {
    const checked = jsons.check(StoredEventSchema, data);
    if (!checked.ok) throw unexpectedAnswerError(path);
    yield checked.value;
  }
}

async function getTaskState(stateQuery: TaskStateQuery): Promise<FoldedTask> {
  const { project, task, fullChecks } = stateQuery;
  const query = new URLSearchParams({ project, full_checks: String(fullChecks) });
  if (stateQuery.head !== undefined) query.set("head", stateQuery.head);
  if (stateQuery.clean !== undefined) query.set("clean", String(stateQuery.clean));
  return await api().get(`tasks/${encodeURIComponent(task)}/state?${query}`, FoldedTaskSchema);
}

async function passGate(taskHead: TaskHead): Promise<PassedGate> {
  const { project, task, head, clean, fullChecks } = taskHead;
  const query = new URLSearchParams({ project });
  const body = { head, clean, full_checks: fullChecks };
  try {
    return await api().post(
      `tasks/${encodeURIComponent(task)}/gate?${query}`,
      body,
      PassedGateSchema,
    );
  } catch (e) {
    throw gateRefusalOf(e) ?? e;
  }
}

function gateRefusalOf(error: unknown): Error | null {
  if (failedStatus(error) !== HTTP_STATUS.conflict) return null;
  const refusal = GateRefusalSchema.safeParse(failedData(error));
  if (!refusal.success || refusal.data.code !== GATE_REFUSED) return null;
  const { detail, missing } = refusal.data;
  return gateRefusedError({ detail, missing: missing ?? [] });
}

async function openPullRequest(pullRequest: NewPullRequest): Promise<HttpAnswer<PullRequest>> {
  return await api().postWithStatus("pull-requests", pullRequest, PullRequestSchema);
}

async function findPullRequest(task: EventTask): Promise<PullRequest | null> {
  const query = new URLSearchParams({ project: task.project, task: task.task, limit: "1" });
  const [newest] = await api().get(`pull-requests?${query}`, PullRequestSchema.array());
  return newest ?? null;
}

async function startRun(run: NewRun): Promise<string> {
  const started = await api().post("runs", run, RunSchema);
  return started.name;
}

async function startNextStep(task: EventTask): Promise<StartedStep> {
  const query = new URLSearchParams({ project: task.project });
  const path = `tasks/${encodeURIComponent(task.task)}/next?${query}`;
  return await api().post(path, undefined, StartedStepSchema);
}

async function removeRun(name: string): Promise<void> {
  await api().delete(`runs/${encodeURIComponent(name)}`);
}

async function getTask(task: EventTask): Promise<Task> {
  const query = new URLSearchParams({ project: task.project });
  return await api().get(`tasks/${encodeURIComponent(task.task)}?${query}`, TaskSchema);
}

async function addAgent(name: string): Promise<Agent> {
  return await api().post("agents", { kind: AGENT_KIND, name }, AgentSchema);
}

async function listAgents(): Promise<Agent[]> {
  return await api().get("agents", AgentSchema.array());
}

async function writeAgentLogin(login: AgentLogin): Promise<WrittenLogin> {
  const body = { value: login.credentials, agent_name: login.name };
  return await api().put("agents/login", body, WrittenLoginSchema);
}

async function fileReport(report: NewReport): Promise<Report> {
  return await api().post("reports", report, ReportSchema);
}

async function getMe(): Promise<Me> {
  return await api().get("me", MeSchema);
}

async function listProjects(): Promise<TenportProject[]> {
  return await api().get("projects", TenportProjectSchema.array());
}

async function addLaneTask(added: NewLaneTask): Promise<AddedLaneTask> {
  const { organization, phase, projectName, task, title, description } = added;
  const body = { organization, phase, project_name: projectName, task, title, description };
  return await api().post(`${lanePath(added)}/tasks`, body, AddedLaneTaskSchema);
}

async function orderLaneTasks(order: NewTaskOrder): Promise<OrderedTasks> {
  const { organization, projectName, task, onProjectName, onTask, removed } = order;
  const body = {
    organization,
    project_name: projectName,
    task,
    on_project_name: onProjectName,
    on_task: onTask,
    removed,
  };
  return await api().post(`${lanePath(order)}/task-orders`, body, TaskOrderSchema);
}

async function sendLaneEvents(events: LaneEvent[]): Promise<void> {
  await api().post("events", events, RecordedEventsSchema);
}

async function getLane(lane: EventLane): Promise<Lane> {
  const query = new URLSearchParams({ organization: lane.organization });
  return await api().get(`${lanePath(lane)}?${query}`, LaneSchema);
}

async function planPhase(plan: NewPhase): Promise<PlannedPhase> {
  const { organization, name, done_when } = plan;
  const path = `${lanePath(plan)}/phases`;
  return await api().post(path, { organization, name, done_when }, PlannedPhaseSchema);
}

async function listLanes(organization: string): Promise<LaneSummary[]> {
  const query = new URLSearchParams({ organization });
  return await api().get(`lanes?${query}`, LaneSummariesSchema);
}

async function listLaneEvents(page: LaneEventsPage): Promise<StoredLaneEvent[]> {
  const { lane, after } = page;
  const query = new URLSearchParams({
    organization: lane.organization,
    limit: String(EVENTS_PAGE_LIMIT),
  });
  if (after !== null) query.set("after", String(after));
  const events = await api().get(`${lanePath(lane)}/events?${query}`, StoredLaneEventsSchema);
  const last = events.at(-1);
  if (events.length < EVENTS_PAGE_LIMIT || last === undefined) return events;
  const rest = await listLaneEvents({ lane, after: last.position });
  return [...events, ...rest];
}

function lanePath(lane: EventLane): string {
  return `lanes/${encodeURIComponent(lane.lane)}`;
}

function api(): HttpClient {
  const server = env().tenport;
  if (server === null) throw noTenportError();
  return http.client(server);
}
