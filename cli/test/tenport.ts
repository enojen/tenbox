import { z } from "zod";
import { AGENT_KIND, type Agent } from "../../domain/agents.ts";
import {
  type Card,
  type FoldedTask,
  GATE_GAP,
  NEXT_STEP,
  RUNS_ON,
  type TaskState,
  type TryRecord,
} from "../../domain/events.ts";
import { RUN_KIND } from "../../domain/runs.ts";
import { jsons, objects } from "../../domain/utils.ts";
import { PULL_REQUEST_STATE } from "../infra/tenport.ts";
import { answerLanes, type FakeLanes, newFakeLanes } from "./tenportLanes.ts";

const HTTP_OK = 200;
const HTTP_CREATED = 201;
const HTTP_NO_CONTENT = 204;
const HTTP_BAD_REQUEST = 400;
const HTTP_NOT_FOUND = 404;
const HTTP_CONFLICT = 409;

export const TENPORT_TOKEN = "tbx_test";
export const LOGIN_CHANGED = "2026-11-19T09:00:00Z";
export const REPORT_ID = "r-k3x9qa";
export const PULL_REQUEST_NUMBER = 12;
export const PULL_REQUEST_URL = "https://github.com/enojen/demo/pull/12";
export const TASK_TITLE = "Cancel a booking";
export const TASK_DESCRIPTION = "A cancelled booking frees its slot.";
export const TASK_COMMENT = {
  author: "enojen",
  date: "2026-12-05T08:00:00Z",
  body: "Keep the slot table.",
};
const REPORT_FILED_AT = "2026-12-05T09:00:00Z";

interface TenportRequest {
  method: string;
  path: string;
  query: string;
  authorization: string | null;
  body: unknown;
}

export interface FakeTenport {
  url: string;
  agents: Agent[];
  storedEvents: Record<string, unknown>[];
  busyTasks: string[];
  lanes: FakeLanes;
  runtime: FakeRuntime;
  nextStep: FakeNextStep;
  requests(): TenportRequest[];
  events(): Record<string, unknown>[];
  answerNext(status: number, problem?: AnswerProblem): void;
  setFoldedTask(folded: FoldedTask | FoldOfEvents): void;
  endStreams(): void;
  refuseNextFollow(status: number): void;
  beforeAnswer(step: () => Promise<void>): void;
  setPullRequest(pullRequest: FakePullRequest): void;
  use(): void;
  stop(): void;
}

interface AnswerProblem {
  code: string;
  detail: string;
  missing?: string[];
}

const EMPTY_TASK_STATE: TaskState = {
  intent: null,
  decisions: [],
  last_check: null,
  last_note: null,
  try_record: null,
  try_runs: [],
  try_runs_since_gate: [],
  scenario_reports_since_gate: [],
  try_record_times_since_gate: [],
  recorded_scenarios_since_gate: [],
  runtime_failures: [],
  reviews: [],
  gates: [],
  cards: [],
  running_sessions: [],
  runs_on: RUNS_ON.local,
  base: null,
};

type FoldOfEvents = (storedEvents: Record<string, unknown>[]) => FoldedTask;

export interface FoldedTaskChange extends Partial<Omit<FoldedTask, "state">> {
  state?: Partial<TaskState>;
}

export function foldedTaskOf(change: FoldedTaskChange = {}): FoldedTask {
  const { state, ...answer } = change;
  return {
    step: NEXT_STEP.worker,
    sha: null,
    gaps: [GATE_GAP.intent, GATE_GAP.fastCheck, GATE_GAP.review, GATE_GAP.try, GATE_GAP.note],
    unproved: [],
    card: null,
    failed_full_check: null,
    try_failure: null,
    waits_for: null,
    ...answer,
    state: { ...EMPTY_TASK_STATE, ...state },
  };
}

const StoredCardOpenedSchema = z.looseObject({
  type: z.literal("card.opened"),
  id: z.string(),
  question: z.string(),
  options: z.array(z.string()),
});

const StoredCardAnsweredSchema = z.looseObject({
  type: z.literal("card.answered"),
  card: z.string(),
  answer: z.string(),
});

export function foldedCardsOf(storedEvents: Record<string, unknown>[]): FoldedTask {
  const cards: Card[] = storedEvents.flatMap((event) => {
    const opened = StoredCardOpenedSchema.safeParse(event);
    if (!opened.success) return [];
    const { id, question, options } = opened.data;
    return [{ card: id, question, options, answer: answerOf(storedEvents, id) }];
  });
  const open = cards.findLast((card) => card.answer === null);
  const card = open === undefined ? null : openCardOf(open);
  return foldedTaskOf({ card, state: { cards } });
}

function openCardOf(open: Card): Card {
  const { card, question, options } = open;
  return { card, question, options };
}

function answerOf(storedEvents: Record<string, unknown>[], card: string): string | null {
  const answers = storedEvents.flatMap((event) => {
    const answered = StoredCardAnsweredSchema.safeParse(event);
    return answered.success && answered.data.card === card ? [answered.data.answer] : [];
  });
  return answers.at(0) ?? null;
}

const StoredTaskStartedSchema = z.looseObject({
  type: z.literal("task.started"),
  base: z.string(),
  runs_on: z.enum(Object.values(RUNS_ON)).optional(),
});

export function foldedStartOf(storedEvents: Record<string, unknown>[]): FoldedTask {
  const started = storedEvents
    .map((event) => StoredTaskStartedSchema.safeParse(event))
    .find((parsed) => parsed.success);
  if (started?.data === undefined) return foldedTaskOf();
  const { base, runs_on = RUNS_ON.local } = started.data;
  return foldedTaskOf({ state: { base, runs_on } });
}

type TryState = Pick<
  TaskState,
  | "gates"
  | "try_record"
  | "try_runs"
  | "try_runs_since_gate"
  | "scenario_reports_since_gate"
  | "try_record_times_since_gate"
  | "recorded_scenarios_since_gate"
>;

const EMPTY_SINCE_GATE = {
  try_runs_since_gate: [],
  scenario_reports_since_gate: [],
  try_record_times_since_gate: [],
  recorded_scenarios_since_gate: [],
};

const EMPTY_TRY_STATE: TryState = {
  gates: [],
  try_record: null,
  try_runs: [],
  ...EMPTY_SINCE_GATE,
};

const StoredTryEventSchema = z.looseObject({
  type: z.string(),
  sha: z.string().default(""),
  scenario: z.number().nullable().default(null),
  started_at: z.string().optional(),
  scenarios: z.array(z.string()).optional(),
  reason: z.string().default(""),
  ok: z.boolean().default(false),
  errors: z.array(z.string()).default([]),
  warnings: z.array(z.string()).default([]),
});

type StoredTryEvent = z.infer<typeof StoredTryEventSchema>;

export function foldedTryStateOf(storedEvents: Record<string, unknown>[]): TryState {
  return storedEvents
    .map((event) => StoredTryEventSchema.parse(event))
    .reduce(foldTryEvent, EMPTY_TRY_STATE);
}

function foldTryEvent(state: TryState, event: StoredTryEvent): TryState {
  const { type, sha } = event;
  switch (type) {
    case "gate.passed":
      return { ...state, gates: [...state.gates, sha], ...EMPTY_SINCE_GATE };
    case "try.written":
      return { ...state, try_record: tryRecordOf(event) };
    case "try.finished":
      return withTryRun(state, event);
    case "try.scenario_finished":
      return withScenarioReport(state, event);
    case "try.call_made":
    case "try.db_queried":
      return withRecordedScenario(withRecordTime(state, event.started_at), event.scenario);
    case "try.logs_read":
      return withRecordedScenario(state, event.scenario);
    default:
      return state;
  }
}

function tryRecordOf(event: StoredTryEvent): TryRecord {
  const { scenarios, reason } = event;
  return scenarios === undefined ? { none: true, reason } : { scenarios };
}

function withTryRun(state: TryState, event: StoredTryEvent): TryState {
  const { sha, ok, errors, warnings } = event;
  const run = { sha, ok, errors, warnings };
  const { try_runs, try_runs_since_gate } = state;
  return {
    ...state,
    try_runs: [...try_runs, run],
    try_runs_since_gate: [...try_runs_since_gate, run],
  };
}

function withScenarioReport(state: TryState, event: StoredTryEvent): TryState {
  const { sha, scenario, errors, warnings } = event;
  const report = { sha, scenario: scenario ?? 0, ok: errors.length === 0, errors, warnings };
  return { ...state, scenario_reports_since_gate: [...state.scenario_reports_since_gate, report] };
}

function withRecordTime(state: TryState, startedAt: string | undefined): TryState {
  if (startedAt === undefined) return state;
  const times = [...state.try_record_times_since_gate, startedAt];
  return { ...state, try_record_times_since_gate: times };
}

function withRecordedScenario(state: TryState, scenario: number | null): TryState {
  if (scenario === null) return state;
  const scenarios = [...state.recorded_scenarios_since_gate, scenario];
  return { ...state, recorded_scenarios_since_gate: scenarios };
}

interface PlannedAnswer {
  status: number;
  problem?: AnswerProblem | undefined;
}

const NewAgentSchema = z.object({ name: z.string() });
const NewPullRequestSchema = z.object({
  project: z.string(),
  task: z.string(),
  ready: z.boolean().optional(),
});

interface FakePullRequest {
  project: string;
  task: string;
  draft: boolean;
  state: PullRequestState;
  head_sha: string | null;
}

type PullRequestState = (typeof PULL_REQUEST_STATE)[keyof typeof PULL_REQUEST_STATE];

export function startFakeTenport(): FakeTenport {
  const requests: TenportRequest[] = [];
  const agents: Agent[] = [];
  const storedEvents: Record<string, unknown>[] = [];
  const busyTasks: string[] = [];
  const pullRequests: FakePullRequest[] = [];
  const lanes = newFakeLanes();
  const runtime = { ...READY_RUNTIME };
  const nextStep: FakeNextStep = { step: null, run: null };
  const answers: PlannedAnswer[] = [];
  const steps: (() => Promise<void>)[] = [];
  const folded: { fold: FoldOfEvents } = { fold: () => foldedTaskOf() };
  const streams: { end: boolean; refusals: number[] } = { end: false, refusals: [] };
  const server = Bun.serve({
    port: 0,
    async fetch(request, served) {
      const text = await request.text();
      const url = new URL(request.url);
      const path = url.pathname;
      const query = url.search;
      const authorization = request.headers.get("authorization");
      const body = jsons.parse(text);
      const received = { method: request.method, path, query, authorization, body };
      requests.push(received);
      const step = steps.shift();
      if (step !== undefined) await step();
      if (isFollow(received)) {
        served.timeout(request, 0);
        const refusal = streams.refusals.shift();
        if (refusal !== undefined) return new Response("starting", { status: refusal });
        return followEvents({ storedEvents, query, ends: streams.end, signal: request.signal });
      }
      const state = {
        request: received,
        query,
        agents,
        storedEvents,
        busyTasks,
        pullRequests,
        lanes,
        runtime,
        nextStep,
        folded: folded.fold(storedEvents),
      };
      return answer(state, answers.shift());
    },
  });
  const url = `http://localhost:${server.port}`;
  return {
    url,
    agents,
    storedEvents,
    busyTasks,
    lanes,
    runtime,
    nextStep,
    requests: () => requests,
    events: () => requests.filter((sent) => sent.path === "/events").flatMap(eventsOf),
    answerNext: (status, problem) => answers.push({ status, problem }),
    setFoldedTask: (task) => {
      folded.fold = typeof task === "function" ? task : () => task;
    },
    endStreams: () => {
      streams.end = true;
    },
    refuseNextFollow: (status) => streams.refusals.push(status),
    beforeAnswer: (step) => steps.push(step),
    setPullRequest: (pullRequest) => {
      const others = pullRequests.filter((other) => !isPullRequestOf(other, pullRequest));
      pullRequests.splice(0, pullRequests.length, ...others, pullRequest);
    },
    use: () => {
      process.env.TENPORT_URL = url;
      process.env.TENPORT_TOKEN = TENPORT_TOKEN;
    },
    stop: () => server.stop(true),
  };
}

function eventsOf(request: TenportRequest): Record<string, unknown>[] {
  return Array.isArray(request.body) ? request.body.filter(objects.isRecord) : [];
}

interface FakeState {
  request: TenportRequest;
  query: string;
  agents: Agent[];
  storedEvents: Record<string, unknown>[];
  busyTasks: string[];
  pullRequests: FakePullRequest[];
  lanes: FakeLanes;
  runtime: FakeRuntime;
  nextStep: FakeNextStep;
  folded: FoldedTask;
}

function answer(state: FakeState, planned: PlannedAnswer = { status: HTTP_OK }): Response {
  const { status, problem } = planned;
  if (status !== HTTP_OK) return Response.json({ status, ...problem }, { status });
  const { request, agents } = state;
  const { method, path } = request;
  const laneAnswer = answerLanes(state.lanes, { ...request, query: state.query });
  if (laneAnswer !== null) return laneAnswer;
  if (path === "/pull-requests") return answerPullRequests(state);
  if (path.startsWith("/tasks/")) return answerTasks(state);
  if (path === "/events") return storeEvents(state);
  if (method === "GET" && path === "/agents") return Response.json(agents);
  if (method === "POST" && path === "/agents") return addAgent(agents, request.body);
  if (method === "POST" && path === "/reports") return fileReport(request.body);
  if (method === "POST" && path === "/runs") return startRun(request.body, state.busyTasks);
  if (path.startsWith("/runs/")) return answerRun(state);
  return answerAgentLogin(state);
}

function answerPullRequests(state: FakeState): Response {
  const { request, pullRequests } = state;
  if (request.method === "POST") return openPullRequest(pullRequests, request.body);
  return listPullRequests(pullRequests, state.query);
}

function storeEvents(state: FakeState): Response {
  const sent = eventsOf(state.request);
  if (sent.some((event) => closesATaskNotOpen(state.storedEvents, event))) return eventRefused();
  state.storedEvents.push(...sent.map(judgedEvent));
  return Response.json({ stored: sent.length, skipped: 0 });
}

const RawCheckSchema = z.looseObject({
  name: z.string(),
  exit_code: z.number(),
  rerun_exit_code: z.number().nullable(),
});

const RawCheckFinishedSchema = z.looseObject({
  type: z.literal("check.finished"),
  checks: z.array(RawCheckSchema),
});

function judgedEvent(event: Record<string, unknown>): Record<string, unknown> {
  const raw = RawCheckFinishedSchema.safeParse(event);
  if (!raw.success || "ok" in event) return event;
  const failed = raw.data.checks.filter(
    (check) => check.exit_code !== 0 && check.rerun_exit_code !== 0,
  );
  const names = failed.map((check) => check.name).join(", ");
  const summary = failed.length === 0 ? "the fake Tenport: all pass" : `the fake Tenport: ${names}`;
  return { ...event, ok: failed.length === 0, summary };
}

function closesATaskNotOpen(
  storedEvents: Record<string, unknown>[],
  event: Record<string, unknown>,
): boolean {
  if (event.type !== "task.closed") return false;
  const last = storedEvents.findLast(
    (stored) =>
      stored.project === event.project &&
      stored.task === event.task &&
      (stored.type === "task.started" || stored.type === "task.closed"),
  );
  return last?.type !== "task.started";
}

function eventRefused(): Response {
  const problem = {
    type: "about:blank",
    title: "",
    status: HTTP_CONFLICT,
    code: "event-refused",
    detail: "the task is not open",
  };
  return Response.json(problem, { status: HTTP_CONFLICT });
}

const NewLoginByNameSchema = z.object({ agent_name: z.string().nullable() });

function answerAgentLogin(state: FakeState): Response {
  const { request, agents } = state;
  if (request.method !== "PUT" || request.path !== "/agents/login")
    return new Response(null, { status: HTTP_NOT_FOUND });
  const { agent_name: name } = NewLoginByNameSchema.parse(request.body);
  const agent = agents.find((one) => (name === null ? one.default : one.name === name));
  if (agent === undefined && name === null)
    return Response.json({ code: "no-agent" }, { status: HTTP_BAD_REQUEST });
  if (agent === undefined) return new Response(null, { status: HTTP_NOT_FOUND });
  return Response.json({ agent: agent.id, changed: LOGIN_CHANGED });
}

function answerTasks(state: FakeState): Response {
  const { request, query, storedEvents, folded } = state;
  if (request.method === "POST" && /^\/tasks\/[^/]+\/next$/.test(request.path))
    return answerNextStep(state);
  if (/^\/tasks\/[^/]+\/state$/.test(request.path)) return Response.json(folded);
  if (/^\/tasks\/[^/]+\/gate$/.test(request.path))
    return Response.json({ ...folded, warnings: folded.gaps });
  if (/^\/tasks\/[^/]+\/events$/.test(request.path))
    return Response.json(eventsPage(storedEvents, query));
  const task = request.path.match(/^\/tasks\/([^/]+)$/)?.[1];
  if (task !== undefined) return Response.json(readTask(task, storedEvents));
  return new Response(null, { status: HTTP_NOT_FOUND });
}

function answerNextStep(state: FakeState): Response {
  const task = state.request.path.split("/")[2] ?? "";
  if (state.busyTasks.includes(task)) return machineBusy();
  return Response.json(state.nextStep);
}

function eventsPage(storedEvents: Record<string, unknown>[], query: string): unknown[] {
  const params = new URLSearchParams(query);
  const limit = Number(params.get("limit") ?? "50");
  return eventsAfter(storedEvents, afterOf(params)).slice(0, limit);
}

function afterOf(params: URLSearchParams): number {
  return Number(params.get("after") ?? "0");
}

function eventsAfter(storedEvents: Record<string, unknown>[], after: number): PositionedEvent[] {
  const positioned = storedEvents.map((event, index) => ({ ...event, position: index + 1 }));
  return positioned.filter((event) => event.position > after);
}

type PositionedEvent = Record<string, unknown> & { position: number };

function isFollow(request: TenportRequest): boolean {
  const followed = new URLSearchParams(request.query).get("follow") === "true";
  return followed && /^\/tasks\/[^/]+\/events$/.test(request.path);
}

interface FollowedEvents {
  storedEvents: Record<string, unknown>[];
  query: string;
  ends: boolean;
  signal: AbortSignal;
}

const FOLLOW_READ_MS = 10;

function followEvents(followed: FollowedEvents): Response {
  const { storedEvents, query, ends, signal } = followed;
  const encoder = new TextEncoder();
  const read = { after: afterOf(new URLSearchParams(query)) };
  const stream = new ReadableStream({
    async pull(controller) {
      const batch = await nextEvents({ storedEvents, after: read.after, signal });
      if (batch.length === 0) return controller.close();
      read.after = batch.at(-1)?.position ?? read.after;
      controller.enqueue(encoder.encode(batch.map(sseEvent).join("")));
      if (ends) controller.close();
    },
  });
  return new Response(stream, { headers: { "content-type": "text/event-stream" } });
}

interface EventsWait {
  storedEvents: Record<string, unknown>[];
  after: number;
  signal: AbortSignal;
}

async function nextEvents(wait: EventsWait): Promise<PositionedEvent[]> {
  const batch = eventsAfter(wait.storedEvents, wait.after);
  if (batch.length > 0 || wait.signal.aborted) return batch;
  await Bun.sleep(FOLLOW_READ_MS);
  return await nextEvents(wait);
}

function sseEvent(event: PositionedEvent): string {
  return `: keep-alive\n\nid: ${event.position}\ndata: ${JSON.stringify(event)}\n\n`;
}

function readTask(task: string, storedEvents: Record<string, unknown>[]): Record<string, unknown> {
  const ofTask = storedEvents.filter((event) => event.task === task);
  const last = ofTask.findLast((event) => event.type === "task.started");
  const url = `https://github.com/enojen/demo/issues/${task}`;
  return {
    id: task,
    title: TASK_TITLE,
    description: TASK_DESCRIPTION,
    url,
    comments: [TASK_COMMENT],
    base: last === undefined ? null : "main",
    in_progress: ofTask.at(-1)?.type === "task.started",
  };
}

function addAgent(agents: Agent[], body: unknown): Response {
  const { name } = NewAgentSchema.parse(body);
  if (agents.some((agent) => agent.name === name)) {
    const problem = { status: HTTP_CONFLICT, code: "agent-exists", detail: `${name} exists` };
    return Response.json({ type: "about:blank", title: "", ...problem }, { status: HTTP_CONFLICT });
  }
  const id = `a-${agents.length + 1}`;
  const agent = { id, kind: AGENT_KIND, name, default: agents.length === 0, login: null };
  agents.push(agent);
  return Response.json(agent, { status: HTTP_CREATED });
}

function fileReport(body: unknown): Response {
  const filed = objects.isRecord(body) ? body : {};
  const report = { ...filed, id: REPORT_ID, state: "new", filed_at: REPORT_FILED_AT };
  return Response.json(report, { status: HTTP_CREATED });
}

function openPullRequest(pullRequests: FakePullRequest[], body: unknown): Response {
  const { project, task, ready } = NewPullRequestSchema.parse(body);
  const open = pullRequests.find((pullRequest) => isPullRequestOf(pullRequest, { project, task }));
  const draft = ready !== true && (open?.draft ?? true);
  const pullRequest = { project, task, draft, state: PULL_REQUEST_STATE.open, head_sha: null };
  if (open === undefined) pullRequests.push(pullRequest);
  else open.draft = draft;
  const answered = answeredPullRequest(open ?? pullRequest);
  return Response.json(answered, { status: open === undefined ? HTTP_CREATED : HTTP_OK });
}

function listPullRequests(pullRequests: FakePullRequest[], query: string): Response {
  const params = new URLSearchParams(query);
  const task = { project: params.get("project") ?? "", task: params.get("task") ?? "" };
  const listed = pullRequests.filter((pullRequest) => isPullRequestOf(pullRequest, task));
  return Response.json(listed.map(answeredPullRequest));
}

function answeredPullRequest(pullRequest: FakePullRequest): Record<string, unknown> {
  return { ...pullRequest, number: PULL_REQUEST_NUMBER, url: PULL_REQUEST_URL };
}

function isPullRequestOf(pullRequest: FakePullRequest, task: PullRequestTask): boolean {
  return pullRequest.project === task.project && pullRequest.task === task.task;
}

interface PullRequestTask {
  project: string;
  task: string;
}

export const RUN_NAME = "task-t-1-1207-101500";

export const RUNTIME_NAME = "project-runtime-t-1-1207-101500";
export const RUNTIME_ADDRESS = `http://${RUNTIME_NAME}.tenbox.svc.cluster.local:7700`;
export const RUNTIME_SIDECAR = `http://${RUNTIME_NAME}.tenbox.svc.cluster.local:7701`;

interface FakeNextStep {
  step: string | null;
  run: string | null;
}

interface FakeRuntime {
  phase: string;
  address: string | null;
  sidecar: string | null;
  reason: string | null;
}

const READY_RUNTIME: FakeRuntime = {
  phase: "Running",
  address: RUNTIME_ADDRESS,
  sidecar: RUNTIME_SIDECAR,
  reason: null,
};

function answerRun(state: FakeState): Response {
  const { request, runtime } = state;
  if (request.method === "DELETE") return new Response(null, { status: HTTP_NO_CONTENT });
  const name = request.path.replace("/runs/", "");
  const run = {
    name,
    project: "k7f3qa",
    task: "T-1",
    kind: RUN_KIND.projectRuntime,
    class: "build",
    created: "2026-12-14T10:00:00Z",
    ...runtime,
  };
  return Response.json(run);
}

const WORKER_AGENT_FIELDS = ["command", "base", "class", "author"];
const TRY_AGENT_FIELDS = ["sha", "runtime", "prompt"];
const CHECK_RUN_REFUSED_FIELDS = ["command", "setup", "env", "services", "base", "agent"];

function startRun(body: unknown, busyTasks: string[]): Response {
  const run = objects.isRecord(body) ? body : {};
  if (typeof run.task === "string" && busyTasks.includes(run.task)) return machineBusy();
  const missing = missingRunField(run);
  if (missing !== undefined) return badRequest(`missing field \`${missing}\``);
  const refused = CHECK_RUN_REFUSED_FIELDS.find(
    (field) => run.kind === RUN_KIND.checkRun && run[field] !== undefined,
  );
  if (refused !== undefined) return badRequest(`${refused} is not for a check run`);
  const { project, task } = run;
  const name = run.kind === RUN_KIND.projectRuntime ? RUNTIME_NAME : RUN_NAME;
  return Response.json({ name, project, task }, { status: HTTP_CREATED });
}

function missingRunField(run: Record<string, unknown>): string | undefined {
  if (run.kind === RUN_KIND.checkRun) return run.sha === undefined ? "sha" : undefined;
  if (run.kind === RUN_KIND.projectRuntime) return run.sha === undefined ? "sha" : undefined;
  if (run.kind === RUN_KIND.tryAgent)
    return TRY_AGENT_FIELDS.find((field) => run[field] === undefined);
  return WORKER_AGENT_FIELDS.find((field) => run[field] === undefined);
}

function machineBusy(): Response {
  const problem = {
    type: "about:blank",
    title: "",
    status: HTTP_CONFLICT,
    code: "machine-busy",
    detail: "A Job of the task still runs",
  };
  return Response.json(problem, { status: HTTP_CONFLICT });
}

function badRequest(detail: string): Response {
  const problem = { type: "about:blank", title: "", status: HTTP_BAD_REQUEST, detail };
  return Response.json(problem, { status: HTTP_BAD_REQUEST });
}
