import type { EventTask } from "../../domain/events.ts";
import type { CheckRunRequest } from "../../domain/runs.ts";
import { checkRun, type NewRun, workerAgentRun } from "../../domain/runs.ts";
import { tenport } from "../infra/tenport.ts";

export const runs = { startWorkerAgent, startCheckRun };

async function startWorkerAgent(task: EventTask): Promise<string> {
  return await start(workerAgentRun(task));
}

async function startCheckRun(request: CheckRunRequest): Promise<string> {
  return await start(checkRun(request));
}

async function start(run: NewRun): Promise<string> {
  return await tenport.startRun(run);
}
