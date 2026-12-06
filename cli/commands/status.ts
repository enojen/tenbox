import { foldEvents, gateGaps, nextStep, openCard } from "../../domain/events.ts";
import type { TaskId } from "../../domain/ids.ts";
import { sessionStartContext } from "../../domain/sessions.ts";
import { taskDirLink } from "../../domain/taskDirs.ts";
import { events } from "../application/events.ts";
import { getWorktreeHead } from "./done.ts";
import { findTaskText } from "./hook.ts";
import { worktreeHasFullChecks } from "./next.ts";
import { getWorktreeTask } from "./record.ts";
import type { StatusResult } from "./results.ts";

export async function showStatus(id: TaskId): Promise<StatusResult> {
  const { taskWorktree, task } = await getWorktreeTask(id);
  const logged = await events.list({ taskDir: taskDirLink(taskWorktree), task });
  const worktreeHead = await getWorktreeHead(taskWorktree);
  const state = foldEvents(logged);
  const taskText = await findTaskText(task);
  const hasFullChecks = await worktreeHasFullChecks(taskWorktree);
  const taskState = { ...worktreeHead, task: id, state, taskText, hasFullChecks };
  return {
    ok: true,
    task: id,
    step: nextStep(taskState),
    missing: gateGaps(taskState),
    card: openCard(state),
    context: sessionStartContext(taskState),
  };
}
