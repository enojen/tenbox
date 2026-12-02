import { agents } from "../application/agents.ts";
import type { AgentAddResult, AgentLoginResult } from "./results.ts";

export async function addAgent(name: string): Promise<AgentAddResult> {
  const agent = await agents.add(name);
  return { ok: true, agent };
}

export async function loginAgent(name: string | null): Promise<AgentLoginResult> {
  const { agent, changed } = await agents.login(name);
  return { ok: true, agent, changed };
}
