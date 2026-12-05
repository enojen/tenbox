import path from "node:path";
import { failedState } from "../../domain/errors/index.ts";
import {
  type EventTask,
  foldEvents,
  reviewFinished,
  reviewOfMessage,
  sessionStarted,
} from "../../domain/events.ts";
import { type TaskId, taskId } from "../../domain/ids.ts";
import {
  PLUGIN_AGENT,
  readSessionStartInput,
  readSubagentStopInput,
  type SessionStartInput,
  sessionStartContext,
  type TaskTextState,
} from "../../domain/sessions.ts";
import { taskDirLink } from "../../domain/taskDirs.ts";
import { events } from "../application/events.ts";
import { projects } from "../application/projects.ts";
import { files } from "../infra/files.ts";
import { git } from "../infra/git.ts";
import { httpFailureMessage } from "../infra/http.ts";
import { tenport } from "../infra/tenport.ts";
import { getWorktreeHead } from "./done.ts";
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
  const worktreeHead = await getWorktreeHead(taskWorktree);
  const state = foldEvents(logged);
  const taskText = await findTaskText(task);
  const additionalContext = sessionStartContext({ ...worktreeHead, task: id, state, taskText });
  return { hookSpecificOutput: { hookEventName: SESSION_START_EVENT, additionalContext } };
}

export async function runSubagentStopHook(text: string): Promise<NoHookOutput> {
  const input = readSubagentStopInput(text);
  if (input.agent_type !== PLUGIN_AGENT.reviewer) return {};
  const taskWorktree = await findTaskWorktree(input.cwd);
  if (taskWorktree === null) return {};
  const task = await findEventTask(taskWorktree, taskId(path.basename(taskWorktree)));
  if (task === null) return {};
  const review = reviewOfMessage(input.last_assistant_message ?? "");
  const sha = await git.findCommit(taskWorktree, "HEAD");
  const withSha = sha === null ? {} : { sha };
  const body = reviewFinished({ ...task, ...review, ...withSha });
  await events.save({ taskDir: taskDirLink(taskWorktree), body });
  return {};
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

async function findTaskText(task: EventTask | null): Promise<TaskTextState> {
  if (task === null) return failedState("tenbox.yaml has no id");
  try {
    const { title, description } = await tenport.getTask(task);
    return { title, description: description ?? null };
  } catch (e) {
    return failedState(httpFailureMessage(e) ?? e);
  }
}
