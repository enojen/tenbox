import type { TaskId } from "../../domain/ids.ts";
import { sessions } from "../application/sessions.ts";
import { worktrees } from "../application/worktrees/index.ts";
import type { AttachResult } from "./results.ts";

export async function attachTask(id: TaskId): Promise<AttachResult> {
  const taskWorktree = await worktrees.get(id);
  const session = await sessions.attach({ id, dir: taskWorktree });
  return { ok: true, task: id, session };
}
