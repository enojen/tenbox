import { z } from "zod";
import { noAgentError } from "./errors/agents.ts";

export const AGENT_KIND = "claude-code";

export const AgentSchema = z.object({
  id: z.string(),
  kind: z.string(),
  name: z.string(),
  default: z.boolean(),
  login: z.object({ changed: z.string() }).nullable(),
});
export type Agent = z.infer<typeof AgentSchema>;

export const WrittenLoginSchema = z.object({ agent: z.string(), changed: z.string() });
export type WrittenLogin = z.infer<typeof WrittenLoginSchema>;

export function pickAgent(all: Agent[], name: string | null): Agent {
  const agent = all.find((one) => (name === null ? one.default : one.name === name));
  if (agent === undefined) throw noAgentError(name);
  return agent;
}
