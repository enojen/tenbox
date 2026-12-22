import type { EventTask } from "../../domain/events.ts";
import { workerAgentRun } from "../../domain/runs.ts";
import { env } from "../infra/env.ts";
import { git } from "../infra/git.ts";
import { tenport } from "../infra/tenport.ts";

export const runs = { startWorkerAgent, remove };

interface WorkerAgentStart extends EventTask {
  base: string;
}

async function startWorkerAgent(request: WorkerAgentStart): Promise<string> {
  const author = await git.getAuthor(env().cwd);
  return await tenport.startRun(workerAgentRun({ ...request, author }));
}

async function remove(name: string): Promise<void> {
  await tenport.removeRun(name);
}
