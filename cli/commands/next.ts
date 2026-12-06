import { type FoldedState, foldEvents, NEXT_STEP, nextStep } from "../../domain/events.ts";
import type { TaskId } from "../../domain/ids.ts";
import { taskDir, taskDirLink } from "../../domain/taskDirs.ts";
import { events } from "../application/events.ts";
import { SESSION_START_STATE, type SessionStartInfo, sessions } from "../application/sessions.ts";
import type { ClaudeStart } from "../infra/claude/background.ts";
import { env } from "../infra/env.ts";
import { getWorktreeTask, type WorktreeTask } from "./record.ts";
import type { NextResult } from "./results.ts";
import { claudeStart } from "./start.ts";

export async function startNextStep(id: TaskId): Promise<NextResult> {
  const worktreeTask = await getWorktreeTask(id);
  const { taskWorktree, task } = worktreeTask;
  const logged = await events.list({ taskDir: taskDirLink(taskWorktree), task });
  return await startStep({ ...worktreeTask, state: foldEvents(logged) });
}

export interface StepInput extends WorktreeTask {
  state: FoldedState;
}

export async function startStep(input: StepInput): Promise<NextResult> {
  const { task, state } = input;
  const step = nextStep(state);
  const claude = await startSession(input, step === NEXT_STEP.none);
  return { ok: true, task: task.task, step, claude };
}

export function workerStart(input: WorktreeTask): ClaudeStart {
  const { task, manifest } = input;
  const dir = taskDir(env().tenboxHome, task.project, task.task);
  return claudeStart({ manifest, taskDir: dir, id: task.task });
}

async function startSession(input: StepInput, skipped: boolean): Promise<SessionStartInfo> {
  const { taskWorktree, task } = input;
  const start = workerStart(input);
  if (skipped) return { session: start.name, state: SESSION_START_STATE.skipped };
  return await sessions.start({ target: { id: task.task, taskWorktree }, start });
}
