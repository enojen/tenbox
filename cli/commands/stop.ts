import path from "node:path";
import { errorMessage } from "../../domain/errors/index.ts";
import { gatePassedInSession } from "../../domain/events.ts";
import { taskId } from "../../domain/ids.ts";
import { readStopInput, type StopInput } from "../../domain/sessions.ts";
import { taskDirLink } from "../../domain/taskDirs.ts";
import { events } from "../application/events.ts";
import { log } from "../infra/log.ts";
import { findEventTask, findTaskWorktree } from "./hook.ts";
import { continueAfterStop } from "./next.ts";
import type { NoHookOutput } from "./results.ts";

export async function runStopHook(text: string): Promise<NoHookOutput> {
  try {
    await continueChain(text);
  } catch (e) {
    log(`tenbox: stop hook: ${errorMessage(e)}`);
  }
  return {};
}

async function continueChain(text: string): Promise<void> {
  const input = readStopInput(text);
  if (hasBackgroundTask(input)) return;
  const taskWorktree = await findTaskWorktree(input.cwd);
  if (taskWorktree === null) return;
  const id = taskId(path.basename(taskWorktree));
  const task = await findEventTask(taskWorktree, id);
  const logged = await events.list({ taskDir: taskDirLink(taskWorktree), task });
  if (!gatePassedInSession(logged, input.session_id)) return;
  await continueAfterStop({ id, session: input.session_id });
}

function hasBackgroundTask(input: StopInput): boolean {
  return (input.background_tasks ?? []).length > 0;
}
