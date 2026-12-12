import type { TaskId } from "../../domain/ids.ts";
import { taskBranch } from "../../domain/worktrees.ts";
import { git } from "../infra/git.ts";
import { log } from "../infra/log.ts";
import { tenport } from "../infra/tenport.ts";
import { getTaskHead, startStep } from "./next.ts";
import { getWorktreeTask } from "./record.ts";
import type { NextResult } from "./results.ts";

export async function passGate(id: TaskId): Promise<NextResult> {
  const worktreeTask = await getWorktreeTask(id);
  const { taskWorktree, manifest } = worktreeTask;
  const taskHead = await getTaskHead(worktreeTask);
  await git.pushBranch(taskWorktree, taskBranch(manifest.names, id));
  const passed = await tenport.passGate(taskHead);
  if (passed.warnings.length > 0)
    log(`tenbox done: warning: missing ${passed.warnings.join(", ")}`);
  return await startStep({ ...worktreeTask, folded: passed });
}
