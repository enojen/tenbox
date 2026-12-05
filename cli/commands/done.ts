import { noHeadError } from "../../domain/errors/checks.ts";
import { gateRefusedError } from "../../domain/errors/events.ts";
import {
  foldEvents,
  type GateGap,
  gateGaps,
  gatePassed,
  isWarningGap,
  unprovedBehaviours,
} from "../../domain/events.ts";
import type { TaskId } from "../../domain/ids.ts";
import { taskDirLink } from "../../domain/taskDirs.ts";
import { taskBranch } from "../../domain/worktrees.ts";
import { events } from "../application/events.ts";
import { git } from "../infra/git.ts";
import { log } from "../infra/log.ts";
import { startStep } from "./next.ts";
import { getWorktreeTask } from "./record.ts";
import type { NextResult } from "./results.ts";

export async function passGate(id: TaskId): Promise<NextResult> {
  const worktreeTask = await getWorktreeTask(id);
  const { taskWorktree, task, manifest } = worktreeTask;
  const worktreeHead = await getWorktreeHead(taskWorktree);
  const taskDir = taskDirLink(taskWorktree);
  const logged = await events.list({ taskDir, task });
  const state = foldEvents(logged);
  assertGateOpen(id, gateGaps({ ...worktreeHead, state }), unprovedBehaviours(state));
  await git.pushBranch(taskWorktree, taskBranch(manifest.names, id));
  const gate = await events.save({
    taskDir,
    body: gatePassed({ ...task, sha: worktreeHead.head }),
  });
  return await startStep({ ...worktreeTask, state: foldEvents([...logged, gate]) });
}

function assertGateOpen(id: TaskId, gaps: GateGap[], unproved: string[]): void {
  const missing = gaps.filter((gap) => !isWarningGap(gap));
  if (missing.length > 0) throw gateRefusedError({ task: id, missing, unproved });
  const warnings = gaps.filter(isWarningGap);
  if (warnings.length > 0) log(`tenbox done: warning: missing ${warnings.join(", ")}`);
}

export interface WorktreeHead {
  head: string;
  clean: boolean;
}

export async function getWorktreeHead(taskWorktree: string): Promise<WorktreeHead> {
  const head = await git.findCommit(taskWorktree, "HEAD");
  if (head === null) throw noHeadError(taskWorktree);
  const dirty = await git.hasChanges(taskWorktree);
  return { head, clean: !dirty };
}
