import { z } from "zod";
import { noTenportError } from "../../domain/errors/agents.ts";
import { env, type TenportServer } from "./env.ts";
import { type Endpoint, failedStatus, http, wasUnreached } from "./http.ts";

interface EventsPost {
  server: TenportServer;
  events: unknown[];
}

const HTTP_CONFLICT = 409;
const HTTP_BAD_GATEWAY = 502;
const HTTP_SERVICE_UNAVAILABLE = 503;
/** Tenport has one writer: a deploy leaves it without an answer for a few seconds. */
const RETRY_ATTEMPTS = 10;
const RETRY_MS = 1000;

const RecordedSchema = z.object({ stored: z.number(), skipped: z.number() });

/** The kind of coding agent tenbox adds: Claude Code with a claude.ai login. */
const AGENT_KIND = "claude-code";

/** One coding agent of the user and its account; Tenport never gives the login back. */
const AgentSchema = z.object({
  id: z.string(),
  kind: z.string(),
  name: z.string(),
  default: z.boolean(),
  login: z.object({ changed: z.string() }).nullable(),
});
export type Agent = z.infer<typeof AgentSchema>;

const WrittenLoginSchema = z.object({ agent: z.string(), changed: z.string() });
export type WrittenLogin = z.infer<typeof WrittenLoginSchema>;

interface NewAgent {
  server: TenportServer;
  name: string;
}

interface AgentLogin {
  server: TenportServer;
  agent: string;
  /** The text of the claude.ai login file. */
  value: string;
}

export const tenport = {
  server,
  sendEvents,
  addAgent,
  listAgents,
  writeAgentLogin,
};

/** `TENPORT_URL` and `TENPORT_TOKEN`; no-tenport without them. */
function server(): TenportServer {
  const found = env().tenport;
  if (found === null) throw noTenportError();
  return found;
}

async function sendEvents(post: EventsPost): Promise<void> {
  const { server, events } = post;
  try {
    await http.post({
      endpoint: endpoint(server, "/events"),
      body: events,
      schema: RecordedSchema,
    });
  } catch (e) {
    if (failedStatus(e) !== HTTP_CONFLICT) throw e;
  }
}

function addAgent(added: NewAgent): Promise<Agent> {
  const { server, name } = added;
  const body = { kind: AGENT_KIND, name };
  const request = { endpoint: endpoint(server, "/agents"), body, schema: AgentSchema };
  return retried(() => http.post(request));
}

function listAgents(server: TenportServer): Promise<Agent[]> {
  const request = { endpoint: endpoint(server, "/agents"), schema: z.array(AgentSchema) };
  return retried(() => http.get(request));
}

/** `PUT /agents/{agent}/login`: Tenport writes it to the Secret of the agent and keeps no copy. */
function writeAgentLogin(login: AgentLogin): Promise<WrittenLogin> {
  const { server, agent, value } = login;
  const path = `/agents/${encodeURIComponent(agent)}/login`;
  const request = { endpoint: endpoint(server, path), body: { value }, schema: WrittenLoginSchema };
  return retried(() => http.put(request));
}

function endpoint(server: TenportServer, path: string): Endpoint {
  return {
    service: "tenport",
    url: `${server.url.replace(/\/+$/, "")}${path}`,
    headers: { Authorization: `Bearer ${server.token}` },
    errorCode: "tenport",
  };
}

/** Asks again while Tenport gives no answer, as during a deploy, for a few seconds. */
async function retried<T>(call: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await call();
    } catch (e) {
      if (attempt === RETRY_ATTEMPTS || !isGap(e)) throw e;
      await Bun.sleep(RETRY_MS);
    }
  }
}

function isGap(error: unknown): boolean {
  const status = failedStatus(error);
  return wasUnreached(error) || status === HTTP_BAD_GATEWAY || status === HTTP_SERVICE_UNAVAILABLE;
}
