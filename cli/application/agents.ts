import type { Agent, WrittenLogin } from "../../domain/agents.ts";
import { agentExistsError, noAgentError, noLoginError } from "../../domain/errors/agents.ts";
import { claudeCredentials } from "../infra/claude/credentials.ts";
import { files } from "../infra/files.ts";
import { failedStatus, HTTP_STATUS } from "../infra/http.ts";
import { tenport } from "../infra/tenport.ts";

export const agents = { add, login };

async function add(name: string): Promise<Agent> {
  try {
    return await tenport.addAgent(name);
  } catch (e) {
    if (failedStatus(e) === HTTP_STATUS.conflict) throw agentExistsError(name);
    throw e;
  }
}

async function login(name: string | null): Promise<WrittenLogin> {
  const file = claudeCredentials.file();
  const credentials = await files.read(file);
  if (credentials === null) throw noLoginError(file);
  try {
    return await tenport.writeAgentLogin({ name, credentials });
  } catch (e) {
    const status = failedStatus(e);
    const noAgent = name === null ? HTTP_STATUS.badRequest : HTTP_STATUS.notFound;
    if (status === noAgent) throw noAgentError(name);
    throw e;
  }
}
