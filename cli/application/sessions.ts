import { noSessionError } from "../../domain/errors/sessions.ts";
import { noCommandError } from "../../domain/errors/tools.ts";
import type { TaskId } from "../../domain/ids.ts";
import {
  type BackgroundSession,
  type ClaudeRun,
  type ClaudeStart,
  claude,
  isBusy,
} from "../infra/claude/background.ts";
import { elapsedMs, sleepMs } from "../infra/clock.ts";
import { files } from "../infra/files.ts";
import { log } from "../infra/log.ts";

export const SESSION_START_STATE = {
  started: "started",
  exists: "exists",
  skipped: "skipped",
  unavailable: "unavailable",
} as const;

type SessionStartState = (typeof SESSION_START_STATE)[keyof typeof SESSION_START_STATE];

const SESSION_STOP_STATE = { stopped: "stopped", skipped: "skipped" } as const;

export type SessionStopState = (typeof SESSION_STOP_STATE)[keyof typeof SESSION_STOP_STATE];

export interface SessionStartInfo {
  session: string;
  state: SessionStartState;
}

export interface SessionTarget {
  id: TaskId;
  taskWorktree: string;
}

interface SessionStartInput {
  target: SessionTarget;
  start: ClaudeStart;
}

interface SessionEnsureInput extends SessionStartInput {
  enabled: boolean;
}

export const sessions = { ensure, start, attach, stop, anyRunning, waitUntilIdle };

async function ensure(input: SessionEnsureInput): Promise<SessionStartInfo> {
  const { target, enabled } = input;
  const session = input.start.name;
  if (!enabled) return { session, state: SESSION_START_STATE.skipped };
  const existing = await findBackground(target);
  if (existing.length > 0) {
    return logStart(session, SESSION_START_STATE.exists, "a background session exists");
  }
  return await start(input);
}

async function anyRunning(targets: SessionTarget[]): Promise<boolean> {
  const found = await Promise.all(targets.map(findBackground));
  return found.some((listed) => listed.some(isBusy));
}

interface IdleWait {
  targets: SessionTarget[];
  limitMs: number;
}

const POLLS_PER_LIMIT = 40;
const MIN_POLL_MS = 10;

async function waitUntilIdle(wait: IdleWait): Promise<boolean> {
  const { targets, limitMs } = wait;
  const pollMs = Math.max(MIN_POLL_MS, limitMs / POLLS_PER_LIMIT);
  const started = performance.now();
  let busy = await anyRunning(targets);
  while (busy && elapsedMs(started) < limitMs) {
    await sleepMs(pollMs);
    busy = await anyRunning(targets);
  }
  return !busy;
}

async function findBackground(target: SessionTarget): Promise<BackgroundSession[]> {
  const exists = await files.isDir(target.taskWorktree);
  if (!exists) return [];
  const claudeRun = await findRun(target);
  if (claudeRun === null) return [];
  return await claude.listBackground(claudeRun);
}

async function start(input: SessionStartInput): Promise<SessionStartInfo> {
  const { target } = input;
  const session = input.start.name;
  const claudeRun = await findRun(target);
  if (claudeRun === null) {
    return logStart(session, SESSION_START_STATE.unavailable, "claude not found in PATH");
  }
  await claude.startBackground(claudeRun, input.start);
  return logStart(session, SESSION_START_STATE.started, `session ${session} started`);
}

async function attach(target: SessionTarget): Promise<string> {
  const claudeRun = await getRun(target);
  const found = await claude.listBackground(claudeRun);
  const newest = [...found].sort(byStart).at(-1);
  if (newest === undefined) throw noSessionError(target.id);
  await claude.attach(claudeRun, newest.id);
  return newest.id;
}

async function stop(target: SessionTarget): Promise<SessionStopState> {
  const exists = await files.isDir(target.taskWorktree);
  if (!exists) return SESSION_STOP_STATE.skipped;
  const claudeRun = await findRun(target);
  if (claudeRun === null) return SESSION_STOP_STATE.skipped;
  const stopped = await stopAll(claudeRun);
  return stopped.length > 0 ? SESSION_STOP_STATE.stopped : SESSION_STOP_STATE.skipped;
}

async function stopAll(claudeRun: ClaudeRun): Promise<BackgroundSession[]> {
  const found = await claude.listBackground(claudeRun);
  for (const session of found) await claude.stop(claudeRun, session.id);
  return found;
}

async function findRun(target: SessionTarget): Promise<ClaudeRun | null> {
  const binary = claude.find();
  if (binary === null) return null;
  const cwd = await files.realPath(target.taskWorktree);
  return { claude: binary, cwd };
}

async function getRun(target: SessionTarget): Promise<ClaudeRun> {
  const claudeRun = await findRun(target);
  if (claudeRun === null) throw noCommandError("claude");
  return claudeRun;
}

function byStart(a: BackgroundSession, b: BackgroundSession): number {
  return a.startedAt - b.startedAt;
}

function logStart(session: string, state: SessionStartState, message: string): SessionStartInfo {
  log(`tenbox: claude ${message}`);
  return { session, state };
}
