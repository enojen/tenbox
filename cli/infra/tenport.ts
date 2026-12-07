import { z } from "zod";
import {
  AGENT_KIND,
  type Agent,
  AgentSchema,
  type WrittenLogin,
  WrittenLoginSchema,
} from "../../domain/agents.ts";
import { noTenportError } from "../../domain/errors/events.ts";
import {
  type EventTask,
  type LoggedEvent,
  loggedEventOf,
  RecordedEventsSchema,
  StoredEventsSchema,
} from "../../domain/events.ts";
import { type NewReport, type Report, ReportSchema } from "../../domain/reports.ts";
import type { NewRun } from "../../domain/runs.ts";
import { env } from "./env.ts";
import { failedStatus, HTTP_STATUS, type HttpAnswer, type HttpClient, http } from "./http.ts";

interface AgentLogin {
  agent: string;
  credentials: string;
}

const EVENTS_PAGE_LIMIT = 100;

interface EventsPage {
  task: EventTask;
  after: number | null;
}

export interface NewPullRequest extends EventTask {
  description: string;
  ready: boolean;
}

const PullRequestSchema = z.looseObject({
  number: z.number(),
  url: z.string(),
  draft: z.boolean(),
});

type PullRequest = z.infer<typeof PullRequestSchema>;

const CommentSchema = z.looseObject({ author: z.string(), date: z.string(), body: z.string() });

export type Comment = z.infer<typeof CommentSchema>;

const TaskSchema = z.looseObject({
  id: z.string(),
  title: z.string(),
  description: z.string().nullable().exactOptional(),
  url: z.string(),
  comments: CommentSchema.array(),
});

type Task = z.infer<typeof TaskSchema>;

const RunSchema = z.looseObject({ name: z.string() });

export const tenport = {
  sendEvents,
  startRun,
  openPullRequest,
  getTask,
  listTaskEvents,
  addAgent,
  listAgents,
  writeAgentLogin,
  fileReport,
};

async function sendEvents(events: unknown[]): Promise<void> {
  try {
    await api().post("events", events, RecordedEventsSchema);
  } catch (e) {
    if (failedStatus(e) !== HTTP_STATUS.conflict) throw e;
  }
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

async function openPullRequest(pullRequest: NewPullRequest): Promise<HttpAnswer<PullRequest>> {
  return await api().postWithStatus("pull-requests", pullRequest, PullRequestSchema);
}

async function startRun(run: NewRun): Promise<string> {
  const started = await api().post("runs", run, RunSchema);
  return started.name;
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
  const path = `agents/${encodeURIComponent(login.agent)}/login`;
  return await api().put(path, { value: login.credentials }, WrittenLoginSchema);
}

async function fileReport(report: NewReport): Promise<Report> {
  return await api().post("reports", report, ReportSchema);
}

function api(): HttpClient {
  const server = env().tenport;
  if (server === null) throw noTenportError();
  return http.client(server);
}
