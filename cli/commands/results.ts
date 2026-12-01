import type { FailedState } from "../../domain/errors/index.ts";
import type { TrackerKind } from "../../domain/manifests.ts";
import type { CiCheck, CiState, PrState } from "../../domain/prs.ts";
import type { SessionStartInfo, SessionStopState } from "../application/sessions.ts";
import type { SetupResult } from "../application/setups.ts";
import type { StatusUpdate } from "../application/tasks.ts";
import type { BranchRemoveState, WorktreeRemoveState } from "../application/worktrees/index.ts";
import type { Agent } from "../infra/tenport.ts";
import type { PULL_STATE, REMOTE_BRANCH_STATE } from "./close.ts";

/* Command outputs: the shape of the one JSON document each command prints. */

interface TrackerInfo {
  kind: TrackerKind;
  status: StatusUpdate;
}

export interface StartResult {
  ok: true;
  task: string;
  title: string;
  project: string;
  worktree: string;
  branch: string;
  base: string;
  created: boolean;
  task_md: string;
  setup: SetupResult;
  tracker: TrackerInfo;
  claude: SessionStartInfo;
}

/** `tenbox queue`: the status name the tracker set, or `skipped` when its list has no such status. */
export interface QueueResult {
  ok: true;
  task: string;
  tracker: TrackerInfo;
}

/** `tenbox task new`: the task written, or the open task with the same title (`created: false`). */
export interface TaskNewResult {
  ok: true;
  task: string;
  url: string;
  created: boolean;
}

export type SessionState = SessionStopState | FailedState;

interface SessionStopInfo {
  state: SessionState;
}

interface WorktreeRemoveInfo {
  path: string;
  state: WorktreeRemoveState;
}

interface BranchRemoveInfo {
  name: string;
  state: BranchRemoveState;
}

export type PullState = (typeof PULL_STATE)[keyof typeof PULL_STATE] | FailedState;

interface PullInfo {
  base: string;
  state: PullState;
}

export type RemoteBranchState =
  | (typeof REMOTE_BRANCH_STATE)[keyof typeof REMOTE_BRANCH_STATE]
  | FailedState;

interface RemoteBranchInfo {
  name: string;
  state: RemoteBranchState;
}

export interface CloseResult {
  ok: true;
  task: string;
  project: string;
  forced: boolean;
  pull: PullInfo;
  session: SessionStopInfo;
  worktree: WorktreeRemoveInfo;
  branch: BranchRemoveInfo;
  remote_branch: RemoteBranchInfo;
  tracker: TrackerInfo;
}

export interface AttachResult {
  ok: true;
  task: string;
  /** The id of the background session that was opened. */
  session: string;
}

export interface PrInfo {
  number: number;
  url: string;
  draft: boolean;
}

export interface CiResult {
  state: CiState;
  checks: CiCheck[];
}

/** `pr` is null when the branch has no PR yet, as with state `conflict` before the first push. */
export interface PrResult {
  ok: true;
  task: string;
  branch: string;
  state: PrState;
  pr: PrInfo | null;
  /** Only with state `conflict`: the files the merge with the base conflicted in. */
  files?: string[];
  /** Only with `--wait`, on a PR that was pushed: its CI checks. */
  ci?: CiResult;
}

export interface Failure {
  ok: false;
  error: string;
  code: string;
  details?: unknown;
}

/** `tenbox agent add <name>`: the agent as Tenport keeps it. */
export interface AgentAddResult {
  ok: true;
  agent: Agent;
}

/** `tenbox agent login [<name>]`: the agent id and when its login changed; never the login. */
export interface AgentLoginResult {
  ok: true;
  agent: string;
  changed: string;
}
