import type { EventTask } from "../../domain/events.ts";
import { type CheckRunRequest, checkRun, type NewRun, workerAgentRun } from "../../domain/runs.ts";
import { env } from "../infra/env.ts";
import { git } from "../infra/git.ts";
import { tenport } from "../infra/tenport.ts";

export const runs = { startWorkerAgent, startCheckRun };

interface WorkerAgentStart extends EventTask {
  base: string;
}

async function startWorkerAgent(request: WorkerAgentStart): Promise<string> {
  const author = await git.getAuthor(env().cwd);
  return await start(workerAgentRun({ ...request, author }));
}

async function startCheckRun(request: CheckRunRequest): Promise<string> {
  return await start(checkRun(request));
}

async function start(run: NewRun): Promise<string> {
  return await tenport.startRun(run);
}
