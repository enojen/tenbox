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
import { claudeTrust } from "../infra/claude/trust.ts";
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

interface SessionStopResult {
  state: SessionStopState;
  ids: string[];
}

export interface SessionStartInfo {
  session: string;
  state: SessionStartState;
}

export interface SessionTarget {
  dir: string;
}

interface AttachTarget extends SessionTarget {
  id: TaskId;
}

interface SessionStartInput {
  target: SessionTarget;
  start: ClaudeStart;
}

interface SessionEnsureInput extends SessionStartInput {
  enabled: boolean;
}

export const sessions = { ensure, start, attach, stop, anyRunning };

async function ensure(input: SessionEnsureInput): Promise<SessionStartInfo> {
  const { target, enabled } = input;
  const session = input.start.name;
  if (!enabled) return { session, state: SESSION_START_STATE.skipped };
  const existing = await findBackground(target);
  if (existing.length > 0) {
    return logStart(session, SESSION_START_STATE.exists, "a background session exists");
  }
  const trusted = await files.realPath(target.dir);
  await claudeTrust.add(trusted);
  return await start(input);
}

interface RunningQuery {
  targets: SessionTarget[];
  ignoring?: string;
}

async function anyRunning(query: RunningQuery): Promise<boolean> {
  const found = await Promise.all(query.targets.map(findBackground));
  const others = found.flat().filter((listed) => listed.sessionId !== query.ignoring);
  return others.some(isBusy);
}

async function findBackground(target: SessionTarget): Promise<BackgroundSession[]> {
  const exists = await files.isDir(target.dir);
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

async function attach(target: AttachTarget): Promise<string> {
  const claudeRun = await getRun(target);
  const found = await claude.listBackground(claudeRun);
  const newest = [...found].sort(byStart).at(-1);
  if (newest === undefined) throw noSessionError(target.id);
  await claude.attach(claudeRun, newest.id);
  return newest.id;
}

const NOTHING_STOPPED: SessionStopResult = { state: SESSION_STOP_STATE.skipped, ids: [] };

async function stop(target: SessionTarget): Promise<SessionStopResult> {
  const exists = await files.isDir(target.dir);
  if (!exists) return NOTHING_STOPPED;
  const claudeRun = await findRun(target);
  if (claudeRun === null) return NOTHING_STOPPED;
  const stopped = await stopAll(claudeRun);
  if (stopped.length === 0) return NOTHING_STOPPED;
  return { state: SESSION_STOP_STATE.stopped, ids: stopped.map((session) => session.id) };
}

async function stopAll(claudeRun: ClaudeRun): Promise<BackgroundSession[]> {
  const found = await claude.listBackground(claudeRun);
  for (const session of found) await claude.stop(claudeRun, session.id);
  return found;
}

async function findRun(target: SessionTarget): Promise<ClaudeRun | null> {
  const binary = claude.find();
  if (binary === null) return null;
  const cwd = await files.realPath(target.dir);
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
