import type { RetryOptions } from "ky";
import { z } from "zod";
import { noTenportError } from "../../domain/errors/agents.ts";
import { env, type TenportServer } from "./env.ts";
import { type Endpoint, failedStatus, HTTP_STATUS, http, retryWhenUnanswered } from "./http.ts";

interface EventsPost {
  server: TenportServer;
  events: unknown[];
}

/** Tenport has one writer: a deploy leaves it without an answer for a few seconds. */
const RETRY_MS = 1000;
const GAP_RETRY: RetryOptions = {
  limit: 9,
  methods: ["get", "post", "put"],
  statusCodes: [HTTP_STATUS.badGateway, HTTP_STATUS.serviceUnavailable],
  retryOnTimeout: true,
  delay: () => RETRY_MS,
  shouldRetry: retryWhenUnanswered,
};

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
    if (failedStatus(e) !== HTTP_STATUS.conflict) throw e;
  }
}

function addAgent(added: NewAgent): Promise<Agent> {
  const { server, name } = added;
  const body = { kind: AGENT_KIND, name };
  return http.post({
    endpoint: endpoint(server, "/agents"),
    body,
    schema: AgentSchema,
    retry: GAP_RETRY,
  });
}

function listAgents(server: TenportServer): Promise<Agent[]> {
  const schema = z.array(AgentSchema);
  return http.get({ endpoint: endpoint(server, "/agents"), schema, retry: GAP_RETRY });
}

/** `PUT /agents/{agent}/login`: Tenport writes it to the Secret of the agent and keeps no copy. */
function writeAgentLogin(login: AgentLogin): Promise<WrittenLogin> {
  const { server, agent, value } = login;
  const path = `/agents/${encodeURIComponent(agent)}/login`;
  return http.put({
    endpoint: endpoint(server, path),
    body: { value },
    schema: WrittenLoginSchema,
    retry: GAP_RETRY,
  });
}

function endpoint(server: TenportServer, path: string): Endpoint {
  return {
    url: `${server.url.replace(/\/+$/, "")}${path}`,
    headers: { Authorization: `Bearer ${server.token}` },
  };
}
