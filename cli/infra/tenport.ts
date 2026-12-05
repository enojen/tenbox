import {
  AGENT_KIND,
  type Agent,
  AgentSchema,
  type WrittenLogin,
  WrittenLoginSchema,
} from "../../domain/agents.ts";
import { noTenportError } from "../../domain/errors/events.ts";
import { RecordedEventsSchema } from "../../domain/events.ts";
import { type NewReport, type Report, ReportSchema } from "../../domain/reports.ts";
import { env } from "./env.ts";
import { failedStatus, HTTP_STATUS, type HttpClient, http } from "./http.ts";

interface AgentLogin {
  agent: string;
  credentials: string;
}

export const tenport = { sendEvents, addAgent, listAgents, writeAgentLogin, fileReport };

async function sendEvents(events: unknown[]): Promise<void> {
  try {
    await api().post("events", events, RecordedEventsSchema);
  } catch (e) {
    if (failedStatus(e) !== HTTP_STATUS.conflict) throw e;
  }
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
