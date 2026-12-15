import type { EventTask } from "./events.ts";

export const RUN_KIND = {
  workerAgent: "worker-agent",
  checkRun: "check-run",
  projectRuntime: "project-runtime",
  tryAgent: "try-agent",
} as const;

type RunKind = (typeof RUN_KIND)[keyof typeof RUN_KIND];

export const RUNTIME_READY_TIMEOUT_MS = 300_000;

const WORKER_AGENT_CLASS = "build";

export interface Author {
  name: string;
  email: string;
}

export interface NewRun extends EventTask {
  kind: RunKind;
  command?: string[];
  base?: string;
  class?: string;
  author?: Author;
  sha?: string;
  build_image?: boolean;
  runtime?: string;
  prompt?: string;
}

export interface WorkerAgentRunRequest extends EventTask {
  base: string;
  author: Author;
}

export function workerAgentRun(request: WorkerAgentRunRequest): NewRun {
  const { base, author, ...task } = request;
  const command = ["tenbox", "start", task.task];
  return { ...task, kind: RUN_KIND.workerAgent, command, base, class: WORKER_AGENT_CLASS, author };
}

const IDENT = /^(.+) <(.+)> \d+ [+-]\d{4}$/;

export function authorOfIdent(ident: string): Author | null {
  const match = IDENT.exec(ident);
  const [, name, email] = match ?? [];
  return name === undefined || email === undefined ? null : { name, email };
}

export interface CheckRunRequest extends EventTask {
  sha: string;
  buildImage: boolean;
  author: Author;
}

export function checkRun(request: CheckRunRequest): NewRun {
  const { sha, buildImage, author, ...task } = request;
  return { ...task, kind: RUN_KIND.checkRun, sha, build_image: buildImage, author };
}

export interface ProjectRuntimeRequest extends EventTask {
  sha: string;
}

export function projectRuntimeRun(request: ProjectRuntimeRequest): NewRun {
  return { ...request, kind: RUN_KIND.projectRuntime };
}

export interface TryAgentRequest extends ProjectRuntimeRequest {
  runtime: string;
}

export function tryAgentRun(request: TryAgentRequest): NewRun {
  const prompt = `Try the running project of task ${request.task}. Run \`tenbox try show ${request.task}\` first.`;
  return { ...request, kind: RUN_KIND.tryAgent, prompt };
}

export function runtimeNameOf(address: string): string {
  const [name = ""] = new URL(address).hostname.split(".");
  return name;
}
