import type { Agent } from "../../domain/agents.ts";
import type { FailedState } from "../../domain/errors/index.ts";
import type {
  GateGap,
  LoggedEvent,
  NextStep,
  OpenCard,
  TenportEvent,
} from "../../domain/events.ts";
import type { Handoff, Lane, LaneClone, LaneSummary, PhaseState } from "../../domain/lanes.ts";
import type { TryDatabase } from "../../domain/manifests.ts";
import { objects } from "../../domain/utils.ts";
import type { SessionStartInfo, SessionStopState } from "../application/sessions.ts";
import type { SetupResult } from "../application/setups.ts";
import type { BranchDeleteState, WorktreeRemoveState } from "../application/worktrees/index.ts";
import type { Comment } from "../infra/tenport.ts";

export interface StartResult {
  ok: true;
  task: string;
  project: string;
  worktree: string;
  branch: string;
  base: string;
  created: boolean;
  setup: SetupResult;
  agent: SessionStartInfo;
}

export interface ClusterStartResult {
  ok: true;
  task: string;
  project: string;
  branch: string;
  base: string;
  run: string;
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
  state: BranchDeleteState;
}

export const PULL_STATE = { pulled: "pulled", skipped: "skipped" } as const;

export type PullState = (typeof PULL_STATE)[keyof typeof PULL_STATE] | FailedState;

interface PullInfo {
  base: string;
  state: PullState;
}

export const REMOTE_BRANCH_STATE = { deleted: "deleted", skipped: "skipped" } as const;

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
  try_session: SessionStopInfo;
  worktree: WorktreeRemoveInfo;
  branch: BranchRemoveInfo;
  remote_branch: RemoteBranchInfo;
}

export interface AttachResult {
  ok: true;
  task: string;
  session: string;
}

export interface Failure {
  ok: false;
  error: string;
  code: string;
  details?: unknown;
}

export interface AgentAddResult {
  ok: true;
  agent: Agent;
}

export interface ReportResult {
  ok: true;
  report: string;
  state: string;
}

export interface AgentLoginResult {
  ok: true;
  agent: string;
  changed: string;
}

export interface RecordResult {
  ok: true;
  task: string;
  event: TenportEvent;
}

interface SessionStartOutput {
  hookEventName: string;
  additionalContext: string;
}

export interface SessionStartHookResult {
  hookSpecificOutput: SessionStartOutput;
}

interface PreToolUseOutput {
  hookEventName: string;
  permissionDecision: string;
  permissionDecisionReason: string;
}

export interface PreToolUseHookResult {
  hookSpecificOutput: PreToolUseOutput;
}

export type NoHookOutput = Record<string, never>;

export const PULL_REQUEST_STATE = { created: "created", updated: "updated" } as const;

type PullRequestState = (typeof PULL_REQUEST_STATE)[keyof typeof PULL_REQUEST_STATE];

interface PullRequestInfo {
  number: number;
  url: string;
  draft: boolean;
}

export interface PullRequestResult {
  ok: true;
  task: string;
  state: PullRequestState;
  pr: PullRequestInfo;
}

export interface NextResult {
  ok: true;
  task: string;
  step: NextStep;
  agent: SessionStartInfo;
  run?: string;
}

export interface RuntimeRemovedResult {
  ok: true;
  task: string;
  runtime: string;
}

export interface StatusResult {
  ok: true;
  task: string;
  step: NextStep;
  missing: GateGap[];
  card: OpenCard | null;
  context: string;
  events: LoggedEvent[];
}

export interface AskResult {
  ok: true;
  task: string;
  card: string;
  answer: string;
}

export interface AnswerResult {
  ok: true;
  task: string;
  card: string;
  agent: SessionStartInfo;
  run?: string;
}

export interface TryShowResult {
  ok: true;
  task: string;
  worktree: string;
  scenarios: string[];
  address: string | null;
  sidecar: string | null;
  database: TryDatabase | null;
  guide: string | null;
}

export interface ScenarioStartResult {
  ok: true;
  task: string;
  scenario: number;
}

export interface TryRunResult {
  ok: true;
  task: string;
  exit_code: number;
  output: string;
}

export interface TryLogsResult {
  ok: true;
  task: string;
  lines: string[];
}

export interface TaskResult {
  ok: true;
  task: string;
  title: string;
  description: string | null;
  url: string;
  comments: Comment[];
}

export interface LaneOpenResult {
  ok: true;
  organization: string;
  lane: string;
  goal: string;
  lane_dir: string;
}

export interface LaneCloseResult {
  ok: true;
  organization: string;
  lane: string;
  reason: string;
}

export interface LaneListResult {
  ok: true;
  organization: string;
  lanes: LaneSummary[];
}

export interface LaneStartResult {
  ok: true;
  organization: string;
  lane: string;
  lane_dir: string;
  clones: LaneClone[];
  agent: SessionStartInfo;
}

export interface PlainTextOutput {
  text: string;
}

export function isTryRunResult(value: unknown): value is TryRunResult {
  return objects.isRecord(value) && typeof value.exit_code === "number";
}

export function isPlainTextOutput(value: unknown): value is PlainTextOutput {
  return objects.isRecord(value) && typeof value.text === "string" && !("ok" in value);
}

export interface LaneShowResult extends Omit<Lane, "id"> {
  ok: true;
  lane: string;
}

export interface LaneDecisionResult {
  ok: true;
  organization: string;
  lane: string;
  text: string;
  phase?: number;
}

export interface PhasePlanResult {
  ok: true;
  lane: string;
  phase: number;
  name: string;
  done_when: string;
}

export interface PhaseMoveResult {
  ok: true;
  lane: string;
  phase: number;
  state: PhaseState;
}

export interface TaskAddResult {
  ok: true;
  task: string;
  project: string;
  lane: string;
  phase: number;
}

export interface TaskAfterResult {
  ok: true;
  task: string;
  project: string;
  lane: string;
  on_project: string;
  on_task: string;
  removed: boolean;
}

export interface TaskNewResult extends TaskAddResult {
  url: string;
}

export interface HandoffResult {
  ok: true;
  lane: string;
  handoff: Handoff;
}
