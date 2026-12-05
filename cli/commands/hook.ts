import path from "node:path";
import { type EventTask, foldEvents, sessionStarted } from "../../domain/events.ts";
import { type TaskId, taskId } from "../../domain/ids.ts";
import {
  readSessionStartInput,
  type SessionStartInput,
  sessionStartContext,
} from "../../domain/sessions.ts";
import { taskDirLink } from "../../domain/taskDirs.ts";
import { events } from "../application/events.ts";
import { projects } from "../application/projects.ts";
import { files } from "../infra/files.ts";
import { git } from "../infra/git.ts";
import type { NoHookOutput, SessionStartHookResult } from "./results.ts";

const SESSION_START_EVENT = "SessionStart";

export async function runSessionStartHook(
  text: string,
): Promise<SessionStartHookResult | NoHookOutput> {
  const input = readSessionStartInput(text);
  const taskWorktree = await findTaskWorktree(input.cwd);
  if (taskWorktree === null) return {};
  const id = taskId(path.basename(taskWorktree));
  const task = await findEventTask(taskWorktree, id);
  const taskDir = taskDirLink(taskWorktree);
  if (task !== null) await saveStarted(taskDir, task, input);
  const logged = await events.list({ taskDir, task });
  const additionalContext = sessionStartContext({ task: id, state: foldEvents(logged) });
  return { hookSpecificOutput: { hookEventName: SESSION_START_EVENT, additionalContext } };
}

async function findTaskWorktree(cwd: string): Promise<string | null> {
  const top = await git.findTopLevel(cwd);
  if (top === null) return null;
  const started = await files.isDir(taskDirLink(top));
  return started ? top : null;
}

async function findEventTask(taskWorktree: string, id: TaskId): Promise<EventTask | null> {
  const { manifest } = await projects.get(taskWorktree);
  return manifest.id === undefined ? null : { project: manifest.id, task: id };
}

async function saveStarted(taskDir: string, task: EventTask, input: SessionStartInput) {
  const body = sessionStarted({ ...task, session: input.session_id, source: input.source });
  await events.save({ taskDir, body });
}
