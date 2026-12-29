import path from "node:path";
import { errorMessage, failedState } from "../../domain/errors/index.ts";
import { taskNotClosedError } from "../../domain/errors/tasks.ts";
import {
  dirtyBeforeCloseError,
  inTaskWorktreeError,
  noPullRequestError,
  unmergedError,
} from "../../domain/errors/worktrees.ts";
import { type EventTask, sessionStopped, taskClosed } from "../../domain/events.ts";
import type { ProjectId, TaskId } from "../../domain/ids.ts";
import { taskBranch, taskWorktreeDir } from "../../domain/worktrees.ts";
import { events } from "../application/events.ts";
import { projects } from "../application/projects.ts";
import { type SessionTarget, sessions } from "../application/sessions.ts";
import { tries } from "../application/tries.ts";
import { worktrees } from "../application/worktrees/index.ts";
import { claudeTrust } from "../infra/claude/trust.ts";
import { env } from "../infra/env.ts";
import { files } from "../infra/files.ts";
import { git } from "../infra/git.ts";
import { log } from "../infra/log.ts";
import { PULL_REQUEST_STATE, type PullRequest, tenport } from "../infra/tenport.ts";
import {
  type CloseResult,
  PULL_STATE,
  type PullState,
  REMOTE_BRANCH_STATE,
  type RemoteBranchState,
  type SessionState,
} from "./results.ts";

export interface CloseInput {
  id: TaskId;
  force: boolean;
}

const STOPPED_BY_CLOSE = "close";

interface CloseTarget {
  id: TaskId;
  projectId: ProjectId | undefined;
  mainDir: string;
  taskWorktree: string;
  branch: string;
  base: string;
}

export async function closeTask(input: CloseInput): Promise<CloseResult> {
  const { id, force } = input;
  const { cwd, wtRoot } = env();
  const { project, manifest } = await projects.get(cwd);
  const taskWorktree = taskWorktreeDir(wtRoot, project.name, id);
  const branch = taskBranch(manifest.names, id);
  const projectId = manifest.id;
  const { base } = manifest;
  const closeTarget = { id, projectId, mainDir: project.mainDir, taskWorktree, branch, base };
  const hasLocalBranch = await git.branchExists(project.mainDir, branch);
  await assertSafe(closeTarget, force);
  const merged = !force;
  const removeRemote = merged || !hasLocalBranch;
  const pull = await pullBase(closeTarget, merged);
  const session = await stopSessions({ dir: taskWorktree });
  const trySession = await stopTrySessions(projectId, id);
  if (projectId !== undefined) await saveStopped({ project: projectId, task: id }, session.ids);
  await removeTrust(taskWorktree);
  const removed = await worktrees.remove({ project, taskWorktree, branch });
  const remote = await removeRemoteBranch(closeTarget, removeRemote);
  if (projectId !== undefined) await saveClosed(projectId, id);
  return {
    ok: true,
    task: id,
    project: project.name,
    forced: force,
    pull: { base, state: pull },
    session: { state: session.state },
    try_session: { state: trySession.state },
    worktree: { path: taskWorktree, state: removed.worktree },
    branch: { name: branch, state: removed.branch },
    remote_branch: { name: branch, state: remote },
  };
}

async function removeTrust(taskWorktree: string): Promise<void> {
  const exists = await files.isDir(taskWorktree);
  if (!exists) return;
  const real = await files.realPath(taskWorktree);
  await claudeTrust.remove(real);
}

async function saveStopped(task: EventTask, ids: string[]): Promise<void> {
  for (const session of ids)
    await events.save(sessionStopped({ ...task, session, reason: STOPPED_BY_CLOSE }));
}

async function saveClosed(projectId: ProjectId, id: TaskId): Promise<void> {
  const body = taskClosed({ project: projectId, task: id });
  try {
    await events.save(body);
  } catch (e) {
    if (!tenport.isEventRefusal(e)) throw e;
    const task = await tenport.getTask({ project: projectId, task: id });
    if (task.base === null) throw taskNotClosedError(id, tenport.refusalDetail(e));
    log(
      `tenbox close: Tenport refused task.closed, the task is closed already (${errorMessage(e)})`,
    );
  }
}

async function assertSafe(target: CloseTarget, force: boolean): Promise<void> {
  await assertOutsideWorktree(target.taskWorktree);
  if (force) return;
  await assertClean(target);
  await assertMerged(target);
}

async function assertOutsideWorktree(taskWorktree: string): Promise<void> {
  const exists = await files.isDir(taskWorktree);
  if (!exists) return;
  const real = await files.realPath(taskWorktree);
  const cwd = await files.realPath(env().cwd);
  const relative = path.relative(real, cwd);
  const outside = relative.startsWith("..") || path.isAbsolute(relative);
  if (!outside) throw inTaskWorktreeError(taskWorktree);
}

async function assertClean(target: CloseTarget): Promise<void> {
  const isWorktree = await git.isWorktreeRoot(target.taskWorktree);
  if (!isWorktree) return;
  const dirty = await git.hasChanges(target.taskWorktree);
  if (!dirty) return;
  throw dirtyBeforeCloseError(target.taskWorktree);
}

async function assertMerged(target: CloseTarget): Promise<void> {
  const { mainDir, branch } = target;
  const pullRequest = await findPullRequest(target);
  if (pullRequest === null) throw noPullRequestError(target.id);
  const { number, state } = pullRequest;
  if (state !== PULL_REQUEST_STATE.merged)
    throw unmergedError({ branch, reason: `its pull request #${number} is ${state}` });
  await fastForwardBranch(target);
  const head = await git.findCommit(mainDir, `refs/heads/${branch}`);
  if (head === null || head === pullRequest.head_sha) return;
  throw unmergedError({ branch, reason: `its head is not the head of pull request #${number}` });
}

async function findPullRequest(target: CloseTarget): Promise<PullRequest | null> {
  const { projectId, id } = target;
  if (projectId === undefined) return null;
  return await tenport.findPullRequest({ project: projectId, task: id });
}

async function fastForwardBranch(target: CloseTarget): Promise<void> {
  const { mainDir, taskWorktree, branch } = target;
  const hasWorktree = await git.isWorktreeRoot(taskWorktree);
  try {
    await git.fastForwardBranch(hasWorktree ? taskWorktree : mainDir, branch);
  } catch (e) {
    log(`tenbox close: git fetch origin ${branch} failed (${errorMessage(e)})`);
  }
}

async function pullBase(target: CloseTarget, merged: boolean): Promise<PullState> {
  const { mainDir, base } = target;
  if (!merged) return PULL_STATE.skipped;
  try {
    const current = await git.findBranch(mainDir);
    if (current !== base) return PULL_STATE.skipped;
    await git.pull(mainDir, base);
    return PULL_STATE.pulled;
  } catch (e) {
    return failedState(e);
  }
}

async function removeRemoteBranch(
  target: CloseTarget,
  removeRemote: boolean,
): Promise<RemoteBranchState> {
  const { mainDir, branch } = target;
  if (!removeRemote) return REMOTE_BRANCH_STATE.skipped;
  try {
    const exists = await git.remoteBranchExists(mainDir, branch);
    if (!exists) return REMOTE_BRANCH_STATE.skipped;
    await git.deleteRemoteBranch(mainDir, branch);
    return REMOTE_BRANCH_STATE.deleted;
  } catch (e) {
    return failedState(e);
  }
}

interface StoppedSessions {
  state: SessionState;
  ids: string[];
}

async function stopSessions(target: SessionTarget): Promise<StoppedSessions> {
  try {
    return await sessions.stop(target);
  } catch (e) {
    return { state: failedState(e), ids: [] };
  }
}

async function stopTrySessions(
  projectId: ProjectId | undefined,
  id: TaskId,
): Promise<StoppedSessions> {
  if (projectId === undefined) return { state: "skipped", ids: [] };
  const task = { project: projectId, task: id };
  const dir = await tries.ensureDir(task);
  try {
    return await stopSessions({ dir });
  } finally {
    await tries.removeDir(task);
  }
}
