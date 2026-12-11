import type { TaskId } from "../../domain/ids.ts";
import { sessionStartContext } from "../../domain/sessions.ts";
import { events } from "../application/events.ts";
import { findTaskText } from "./hook.ts";
import { getFoldedTask } from "./next.ts";
import { getWorktreeTask } from "./record.ts";
import type { StatusResult } from "./results.ts";

export async function showStatus(id: TaskId): Promise<StatusResult> {
  const worktreeTask = await getWorktreeTask(id);
  const { task } = worktreeTask;
  const logged = await events.list(task);
  const folded = await getFoldedTask(worktreeTask);
  const taskText = await findTaskText(task);
  return {
    ok: true,
    task: id,
    step: folded.step,
    missing: folded.gaps,
    card: folded.card,
    context: sessionStartContext({ task: id, taskText, folded }),
    events: logged,
  };
}
