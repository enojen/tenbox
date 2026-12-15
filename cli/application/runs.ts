import { runtimeNotReadyError } from "../../domain/errors/docker.ts";
import type { EventTask } from "../../domain/events.ts";
import {
  checkRun,
  type NewRun,
  type ProjectRuntimeRequest,
  projectRuntimeRun,
  type TryAgentRequest,
  tryAgentRun,
  workerAgentRun,
} from "../../domain/runs.ts";
import { env } from "../infra/env.ts";
import { git } from "../infra/git.ts";
import { type RunState, tenport } from "../infra/tenport.ts";

export const runs = {
  startWorkerAgent,
  startCheckRun,
  startProjectRuntime,
  startTryAgent,
  waitUntilReady,
  remove,
};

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

async function startProjectRuntime(request: ProjectRuntimeRequest): Promise<string> {
  return await start(projectRuntimeRun(request));
}

async function startTryAgent(request: TryAgentRequest): Promise<string> {
  return await start(tryAgentRun(request));
}

const READY_POLL_MS = 2000;

interface ReadyWait {
  name: string;
  timeoutMs: number;
}

async function waitUntilReady(wait: ReadyWait): Promise<void> {
  const deadline = performance.now() + wait.timeoutMs;
  while (true) {
    const state = await tenport.getRun(wait.name);
    if (isReady(state)) return;
    if (hasEnded(state)) throw runtimeNotReadyError(endReason(state));
    if (performance.now() >= deadline) throw runtimeNotReadyError("the time limit is over");
    await Bun.sleep(READY_POLL_MS);
  }
}

function isReady(state: RunState): boolean {
  return state.address != null && state.sidecar != null;
}

function hasEnded(state: RunState): boolean {
  return state.phase === "Failed" || state.phase === "Succeeded";
}

function endReason(state: RunState): string {
  return `its run is ${state.phase}${state.reason == null ? "" : `: ${state.reason}`}`;
}

async function remove(name: string): Promise<void> {
  await tenport.removeRun(name);
}
