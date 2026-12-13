import path from "node:path";
import { errorMessage, failedState } from "../../domain/errors/index.ts";
import {
  dirtyBeforeCloseError,
  inTaskWorktreeError,
  mergeCommitError,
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
import { GH_STATE, gh, type PullRequestView } from "../infra/gh.ts";
import { git } from "../infra/git.ts";
import { log } from "../infra/log.ts";
import { tenport } from "../infra/tenport.ts";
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

const MERGE_SOURCE = { github: "github", git: "git", unmerged: "unmerged" } as const;

interface CloseTarget {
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
  const closeTarget = { mainDir: project.mainDir, taskWorktree, branch, base };
  const hasLocalBranch = await git.branchExists(project.mainDir, branch);
  const mergedOnGithub = await assertSafe(closeTarget, force);
  const removeRemote = mergedOnGithub || (force && !hasLocalBranch);
  const pull = await pullBase(closeTarget, mergedOnGithub);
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
    log(
      `tenbox close: Tenport refused task.closed, the task is closed already (${errorMessage(e)})`,
    );
  }
}

async function assertSafe(target: CloseTarget, force: boolean): Promise<boolean> {
  await assertOutsideWorktree(target.taskWorktree);
  if (force) return false;
  await assertClean(target);
  return assertMerged(target);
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

async function assertMerged(target: CloseTarget): Promise<boolean> {
  const merge = await findMerge(target);
  if (merge.source === MERGE_SOURCE.unmerged) throw unmergedError(target.branch, target.base);
  if (merge.source === MERGE_SOURCE.git) return false;
  await assertNotMergeCommit(target, merge.sha);
  return true;
}

async function assertNotMergeCommit(target: CloseTarget, sha: string | null) {
  if (sha === null) return;
  const parents = await gh.countParents(target.mainDir, sha);
  if (parents <= 1) return;
  const { mainDir, branch, base } = target;
  const head = await git.findCommit(mainDir, `refs/heads/${branch}`);
  const remote = `origin/${base}`;
  const reason = await headNotInBase(mainDir, head, remote);
  if (reason !== null) throw mergeCommitError({ branch, base: remote, reason });
}

async function headNotInBase(
  mainDir: string,
  head: string | null,
  remote: string,
): Promise<string | null> {
  try {
    await git.fetch(mainDir);
  } catch (e) {
    return `git fetch origin failed (${errorMessage(e)})`;
  }
  if (head === null) return `its branch head is not known, so it is not in ${remote}`;
  const inBase = await git.isAncestor(mainDir, head, remote);
  return inBase ? null : `its branch head is not in ${remote}`;
}

interface Merge {
  source: (typeof MERGE_SOURCE)[keyof typeof MERGE_SOURCE];
  sha: string | null;
}

const UNMERGED: Merge = { source: MERGE_SOURCE.unmerged, sha: null };
const MERGED_IN_GIT: Merge = { source: MERGE_SOURCE.git, sha: null };

async function findMerge(target: CloseTarget): Promise<Merge> {
  const { mainDir, branch, base } = target;
  await fastForwardBranch(target);
  const head = await git.findCommit(mainDir, `refs/heads/${branch}`);
  const pullRequest = await gh.findPullRequest(mainDir, branch);
  if (head === null) return findMergeWithoutLocalBranch(target, pullRequest);
  if (pullRequest !== null && gh.isMergedAt(pullRequest, head))
    return githubMerge(pullRequest.mergeCommit?.oid);
  if (pullRequest === null) {
    const tested = await findTestMerge(target);
    if (tested.source !== MERGE_SOURCE.unmerged) return tested;
  }
  const notInBase = await headNotInBase(mainDir, head, `origin/${base}`);
  if (notInBase !== null) return UNMERGED;
  if (pullRequest?.state === GH_STATE.merged) return githubMerge(pullRequest.mergeCommit?.oid);
  return MERGED_IN_GIT;
}

async function findMergeWithoutLocalBranch(
  target: CloseTarget,
  pullRequest: PullRequestView | null,
): Promise<Merge> {
  const { mainDir, branch, base } = target;
  if (pullRequest?.state === GH_STATE.merged) return githubMerge(pullRequest.mergeCommit?.oid);
  const onOrigin = await git.remoteBranchExists(mainDir, branch).catch(() => false);
  if (!onOrigin) return MERGED_IN_GIT;
  const remoteHead = await git.findCommit(mainDir, `refs/remotes/origin/${branch}`);
  const notInBase = await headNotInBase(mainDir, remoteHead, `origin/${base}`);
  return notInBase === null ? MERGED_IN_GIT : UNMERGED;
}

function githubMerge(sha: string | undefined): Merge {
  return { source: MERGE_SOURCE.github, sha: sha ?? null };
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

async function findTestMerge(target: CloseTarget): Promise<Merge> {
  log("tenbox close: gh pr view failed, using the test merge");
  const merged = await git.isMerged(target.mainDir, target.base, target.branch);
  return merged ? MERGED_IN_GIT : UNMERGED;
}

async function pullBase(target: CloseTarget, mergedOnGithub: boolean): Promise<PullState> {
  const { mainDir, base } = target;
  if (!mergedOnGithub) return PULL_STATE.skipped;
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
