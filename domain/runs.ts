import type { EventTask } from "./events.ts";

const RUN_KIND = { workerAgent: "worker-agent", checkRun: "check-run" } as const;

type RunKind = (typeof RUN_KIND)[keyof typeof RUN_KIND];

export interface NewRun extends EventTask {
  kind: RunKind;
  command?: string[];
  sha?: string;
  build_image?: boolean;
}

export function workerAgentRun(task: EventTask): NewRun {
  return { ...task, kind: RUN_KIND.workerAgent, command: ["tenbox", "start", task.task] };
}

export interface CheckRunRequest extends EventTask {
  sha: string;
  buildImage: boolean;
}

export function checkRun(request: CheckRunRequest): NewRun {
  const { sha, buildImage, ...task } = request;
  return { ...task, kind: RUN_KIND.checkRun, sha, build_image: buildImage };
}
