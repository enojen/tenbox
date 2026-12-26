import path from "node:path";
import { errorMessage, failedState } from "../../domain/errors/index.ts";
import {
  type EventTask,
  gatePassedInSession,
  reviewFinished,
  sessionStarted,
  sessionStopped,
} from "../../domain/events.ts";
import { type TaskId, taskId } from "../../domain/ids.ts";
import { type EventLane, laneOfDir } from "../../domain/lanes.ts";
import {
  GIT_STASH_DENIED,
  laneSessionContext,
  laneUnreadContext,
  PLUGIN_AGENT,
  readPreToolUseInput,
  readSessionEndInput,
  readSessionStartInput,
  readStopInput,
  readSubagentStopInput,
  runsGitStash,
  type SessionStartInput,
  type StopInput,
  type SubagentStopInput,
  sessionStartContext,
  type TaskTextState,
} from "../../domain/sessions.ts";
import { taskDirLink } from "../../domain/taskDirs.ts";
import { namedTaskWorktree } from "../../domain/worktrees.ts";
import { events } from "../application/events.ts";
import { lanes } from "../application/lanes.ts";
import { projects } from "../application/projects.ts";
import { claudeTranscripts } from "../infra/claude/transcripts.ts";
import { env } from "../infra/env.ts";
import { files } from "../infra/files.ts";
import { git } from "../infra/git.ts";
import { httpFailureMessage } from "../infra/http.ts";
import { log } from "../infra/log.ts";
import { tenport } from "../infra/tenport.ts";
import { continueAfterStop, getFoldedTask } from "./next.ts";
import type { NoHookOutput, PreToolUseHookResult, SessionStartHookResult } from "./results.ts";

const SESSION_START_EVENT = "SessionStart";
const PRE_TOOL_USE_EVENT = "PreToolUse";
const DENY = "deny";

export async function runSessionStartHook(
  text: string,
): Promise<SessionStartHookResult | NoHookOutput> {
  const input = readSessionStartInput(text);
  const lane = laneOfDir(env().tenboxHome, input.cwd);
  if (lane !== null) return await laneSessionStart(lane);
  const taskWorktree = await findTaskWorktree(input.cwd);
  if (taskWorktree === null) return {};
  const id = taskId(path.basename(taskWorktree));
  const task = await findEventTask(taskWorktree, id);
  if (task === null) return {};
  await saveStarted(task, input);
  const folded = await getFoldedTask({ task, taskWorktree });
  const taskText = await findTaskText(task);
  return sessionStartOutput(sessionStartContext({ task: id, taskText, folded }));
}

function sessionStartOutput(additionalContext: string): SessionStartHookResult {
  return { hookSpecificOutput: { hookEventName: SESSION_START_EVENT, additionalContext } };
}

async function laneSessionStart(lane: EventLane): Promise<SessionStartHookResult> {
  try {
    const folded = await lanes.get(lane);
    return sessionStartOutput(laneSessionContext(folded));
  } catch (e) {
    const reason = httpFailureMessage(e) ?? errorMessage(e);
    return sessionStartOutput(laneUnreadContext(lane.lane, reason));
  }
}

export async function runSessionEndHook(text: string): Promise<NoHookOutput> {
  try {
    return await saveStopped(text);
  } catch {
    return {};
  }
}

async function saveStopped(text: string): Promise<NoHookOutput> {
  const input = readSessionEndInput(text);
  const lane = laneOfDir(env().tenboxHome, input.cwd);
  if (lane !== null) return await laneSessionEnd(lane);
  const taskWorktree = await findTaskWorktree(input.cwd);
  if (taskWorktree === null) return {};
  const task = await findEventTask(taskWorktree, taskId(path.basename(taskWorktree)));
  if (task === null) return {};
  const body = sessionStopped({ ...task, session: input.session_id, reason: input.reason });
  await events.save(body);
  return {};
}

async function laneSessionEnd(lane: EventLane): Promise<NoHookOutput> {
  await lanes.writeEndedSessionHandoff(lane);
  return {};
}

export async function runSubagentStopHook(text: string): Promise<NoHookOutput> {
  const input = readSubagentStopInput(text);
  if (input.agent_type !== PLUGIN_AGENT.reviewer) return {};
  const taskWorktree = await findReviewedWorktree(input);
  if (taskWorktree === null) return {};
  const task = await findEventTask(taskWorktree, taskId(path.basename(taskWorktree)));
  if (task === null) return {};
  const message = await findReviewerReport(input);
  const sha = await git.findCommit(taskWorktree, "HEAD");
  const withSha = sha === null ? {} : { sha };
  const withAgent = input.agent_id === undefined ? {} : { agent: input.agent_id };
  const body = reviewFinished({ ...task, message, ...withSha, ...withAgent });
  await events.save(body);
  return {};
}

async function findReviewedWorktree(input: SubagentStopInput): Promise<string | null> {
  const named = await findNamedWorktree(input.agent_transcript_path);
  return named ?? findTaskWorktree(input.cwd);
}

async function findNamedWorktree(transcript: string | undefined): Promise<string | null> {
  if (transcript === undefined) return null;
  const prompt = await claudeTranscripts.findPrompt(transcript);
  const named = namedTaskWorktree(env().wtRoot, prompt ?? "");
  if (named === null) return null;
  const exists = await files.isDir(named);
  return exists ? findTaskWorktree(named) : null;
}

async function findReviewerReport(input: SubagentStopInput): Promise<string> {
  const transcript = input.agent_transcript_path;
  const fromTranscript = transcript === undefined ? null : claudeTranscripts.findReport(transcript);
  const report = await fromTranscript;
  return report ?? input.last_assistant_message ?? "";
}

export async function runPreToolUseHook(
  text: string,
): Promise<PreToolUseHookResult | NoHookOutput> {
  try {
    return await denyGitStash(text);
  } catch {
    return {};
  }
}

async function denyGitStash(text: string): Promise<PreToolUseHookResult | NoHookOutput> {
  const input = readPreToolUseInput(text);
  if (!runsGitStash(input.tool_input.command)) return {};
  const taskWorktree = await findTaskWorktree(input.cwd);
  if (taskWorktree === null) return {};
  const hookSpecificOutput = {
    hookEventName: PRE_TOOL_USE_EVENT,
    permissionDecision: DENY,
    permissionDecisionReason: GIT_STASH_DENIED,
  };
  return { hookSpecificOutput };
}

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
  if (task === null) return;
  const logged = await events.list(task);
  if (!gatePassedInSession(logged, input.session_id)) return;
  await continueAfterStop({ id, session: input.session_id });
}

function hasBackgroundTask(input: StopInput): boolean {
  return (input.background_tasks ?? []).length > 0;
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

async function saveStarted(task: EventTask, input: SessionStartInput) {
  const body = sessionStarted({ ...task, session: input.session_id, source: input.source });
  await events.save(body);
}

export async function findTaskText(task: EventTask): Promise<TaskTextState> {
  try {
    const { title, description } = await tenport.getTask(task);
    return { title, description: description ?? null };
  } catch (e) {
    return failedState(httpFailureMessage(e) ?? e);
  }
}
