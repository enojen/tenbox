import { z } from "zod";
import { AGENT_KIND, type Agent } from "../../domain/agents.ts";
import { jsons, objects } from "../../domain/utils.ts";

const HTTP_OK = 200;
const HTTP_CREATED = 201;
const HTTP_NOT_FOUND = 404;
const HTTP_CONFLICT = 409;

export const TENPORT_TOKEN = "tbx_test";
export const LOGIN_CHANGED = "2026-11-19T09:00:00Z";
export const REPORT_ID = "r-k3x9qa";
const REPORT_FILED_AT = "2026-12-05T09:00:00Z";

interface TenportRequest {
  method: string;
  path: string;
  authorization: string | null;
  body: unknown;
}

export interface FakeTenport {
  url: string;
  agents: Agent[];
  requests(): TenportRequest[];
  events(): Record<string, unknown>[];
  answerNext(status: number): void;
  beforeAnswer(step: () => Promise<void>): void;
  use(): void;
  stop(): void;
}

const NewAgentSchema = z.object({ name: z.string() });

export function startFakeTenport(): FakeTenport {
  const requests: TenportRequest[] = [];
  const agents: Agent[] = [];
  const answers: number[] = [];
  const steps: (() => Promise<void>)[] = [];
  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      const text = await request.text();
      const path = new URL(request.url).pathname;
      const authorization = request.headers.get("authorization");
      const received = { method: request.method, path, authorization, body: jsons.parse(text) };
      requests.push(received);
      const step = steps.shift();
      if (step !== undefined) await step();
      return answer(received, agents, answers.shift());
    },
  });
  const url = `http://localhost:${server.port}`;
  return {
    url,
    agents,
    requests: () => requests,
    events: () => requests.filter((sent) => sent.path === "/events").flatMap(eventsOf),
    answerNext: (status) => answers.push(status),
    beforeAnswer: (step) => steps.push(step),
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

function answer(request: TenportRequest, agents: Agent[], status = HTTP_OK): Response {
  if (status !== HTTP_OK) return Response.json({ status }, { status });
  const { method, path } = request;
  if (path === "/events") return Response.json({ stored: eventsOf(request).length, skipped: 0 });
  if (method === "GET" && path === "/agents") return Response.json(agents);
  if (method === "POST" && path === "/agents") return addAgent(agents, request.body);
  if (method === "POST" && path === "/reports") return fileReport(request.body);
  const agent = path.match(/^\/agents\/([^/]+)\/login$/)?.[1];
  if (method === "PUT" && agent !== undefined)
    return Response.json({ agent, changed: LOGIN_CHANGED });
  return new Response(null, { status: HTTP_NOT_FOUND });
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
