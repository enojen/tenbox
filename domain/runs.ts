import type { EventTask } from "./events.ts";

export const RUN_KIND = { workerAgent: "worker-agent", checkRun: "check-run" } as const;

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
  sha?: string;
  build_image?: boolean;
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
