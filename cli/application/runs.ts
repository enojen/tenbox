import type { EventTask } from "../../domain/events.ts";
import { checkRun, type NewRun, workerAgentRun } from "../../domain/runs.ts";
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

interface CheckRunStart extends EventTask {
  sha: string;
  buildImage: boolean;
}

async function startCheckRun(request: CheckRunStart): Promise<string> {
  const author = await git.getAuthor(env().cwd);
  return await start(checkRun({ ...request, author }));
}

async function start(run: NewRun): Promise<string> {
  return await tenport.startRun(run);
}
