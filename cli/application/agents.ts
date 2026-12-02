import { type Agent, pickAgent, type WrittenLogin } from "../../domain/agents.ts";
import { agentExistsError, noLoginError } from "../../domain/errors/agents.ts";
import { claudeCredentials } from "../infra/claude/credentials.ts";
import { files } from "../infra/files.ts";
import { failedStatus, HTTP_STATUS } from "../infra/http.ts";
import { tenport } from "../infra/tenport.ts";

/** The coding agents of the user in Tenport, and the login each one's runs use. */
export const agents = { add, login };

async function add(name: string): Promise<Agent> {
  try {
    return await tenport.addAgent(name);
  } catch (e) {
    if (failedStatus(e) === HTTP_STATUS.conflict) throw agentExistsError(name);
    throw e;
  }
}

/**
 * Sends the claude.ai login file of this computer to the agent with this name, else to the
 * default agent. The file is read before Tenport is asked, and its text is never printed.
 */
async function login(name: string | null): Promise<WrittenLogin> {
  const file = claudeCredentials.file();
  const credentials = await files.read(file);
  if (credentials === null) throw noLoginError(file);
  const all = await tenport.listAgents();
  const agent = pickAgent(all, name);
  return tenport.writeAgentLogin({ agent: agent.id, credentials });
}
