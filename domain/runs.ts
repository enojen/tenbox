import type { EventTask } from "./events.ts";

export const RUN_KIND = {
  workerAgent: "worker-agent",
  checkRun: "check-run",
  projectRuntime: "project-runtime",
  tryAgent: "try-agent",
} as const;

type RunKind = (typeof RUN_KIND)[keyof typeof RUN_KIND];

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

export function runtimeNameOf(address: string): string {
  const [name = ""] = new URL(address).hostname.split(".");
  return name;
}
