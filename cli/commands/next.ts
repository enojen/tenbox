import {
  type FoldedState,
  foldEvents,
  NEXT_STEP,
  type NextStep,
  nextStep,
} from "../../domain/events.ts";
import type { TaskId } from "../../domain/ids.ts";
import { hasFullChecks } from "../../domain/manifests.ts";
import { PLUGIN_AGENT, tryPrompt, trySessionName } from "../../domain/sessions.ts";
import { taskDir, taskDirLink } from "../../domain/taskDirs.ts";
import { checkRuns } from "../application/checkRuns.ts";
import { events } from "../application/events.ts";
import { manifests } from "../application/manifests.ts";
import { projects } from "../application/projects.ts";
import { SESSION_START_STATE, type SessionStartInfo, sessions } from "../application/sessions.ts";
import { tries } from "../application/tries.ts";
import type { ClaudeStart } from "../infra/claude/background.ts";
import { env } from "../infra/env.ts";
import { files } from "../infra/files.ts";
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
  const { task, state, taskWorktree } = input;
  const fullChecksExist = await worktreeHasFullChecks(taskWorktree);
  const step = nextStep({ state, hasFullChecks: fullChecksExist });
  const claude = await startStepWork(input, step);
  return { ok: true, task: task.task, step, claude };
}

async function startStepWork(input: StepInput, step: NextStep): Promise<SessionStartInfo> {
  if (step === NEXT_STEP.try) return await startTry(input);
  if (step !== NEXT_STEP.check) return await startSession(input, step === NEXT_STEP.none);
  const { taskWorktree, task, state } = input;
  const sha = state.gates.at(-1);
  if (sha !== undefined) await checkRuns.start({ id: task.task, sha, taskWorktree });
  return { session: workerStart(input).name, state: SESSION_START_STATE.skipped };
}

const TRY_DIR_PREFIX = "tenbox-try-";

async function startTry(input: StepInput): Promise<SessionStartInfo> {
  const { task, state, taskWorktree, manifest } = input;
  const sha = state.gates.at(-1) ?? "";
  const address = await tries.startRuntime({ id: task.task, sha, taskWorktree });
  const tryDir = await files.makeTempDir(TRY_DIR_PREFIX);
  const start: ClaudeStart = {
    ...workerStart(input),
    addDir: tryDir,
    agent: PLUGIN_AGENT.try,
    name: trySessionName(manifest.names, task.task),
    prompt: tryPrompt({ task: task.task, address }),
  };
  return await sessions.start({ target: { id: task.task, taskWorktree: tryDir }, start });
}

export async function worktreeHasFullChecks(taskWorktree: string): Promise<boolean> {
  const { project } = await projects.get(taskWorktree);
  const manifest = await manifests.get(project.mainDir, taskWorktree);
  return hasFullChecks(manifest);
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
