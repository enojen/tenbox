import path from "node:path";
import { errorMessage, failedState } from "../../domain/errors/index.ts";
import {
  dirtyBeforeCloseError,
  inTaskWorktreeError,
  mergeCommitError,
  unmergedError,
} from "../../domain/errors/prs.ts";
import { taskClosed } from "../../domain/event.ts";
import type { TaskId } from "../../domain/ids.ts";
import { taskDir } from "../../domain/taskDirs.ts";
import { TASK_STATE } from "../../domain/tasks.ts";
import { TASK_STATUS } from "../../domain/trackers.ts";
import { taskBranch, taskWorktreeDir } from "../../domain/worktrees.ts";
import { events } from "../application/event.ts";
import { projects } from "../application/projects.ts";
import { sessions } from "../application/sessions.ts";
import { tasks } from "../application/tasks.ts";
import { worktrees } from "../application/worktrees/index.ts";
import { env, log } from "../infra/env.ts";
import { files } from "../infra/files.ts";
import { GH_STATE, gh } from "../infra/gh.ts";
import { git } from "../infra/git.ts";
import { makeTracker } from "../infra/tracker/index.ts";
import type { CloseResult, PullState, RemoteBranchState, SessionState } from "./results.ts";

export interface CloseInput {
  id: TaskId;
  /** Closes a task with uncommitted changes or commits that are not on `main`. */
  force: boolean;
}

/** What the close did with the base of the main checkout. */
export const PULL_STATE = { pulled: "pulled", skipped: "skipped" } as const;

/** What the close did with the task branch on `origin`. */
export const REMOTE_BRANCH_STATE = { deleted: "deleted", skipped: "skipped" } as const;

/** Who says the branch is merged: GitHub, a test merge in git, or nobody. */
const MERGE_SOURCE = { github: "github", git: "git", unmerged: "unmerged" } as const;

interface CloseTarget {
  mainDir: string;
  taskWorktree: string;
  branch: string;
  base: string;
}

/**
 * Stops the task's background sessions, removes the worktree and the branch and sets the tracker
 * to done. The task dir stays. The safety checks run first; a step with nothing to do is skipped.
 */
export async function closeTask(input: CloseInput): Promise<CloseResult> {
  const { id, force } = input;
  const { cwd, wtRoot, tenboxHome } = env();
  const { project, manifest } = await projects.get(cwd);
  const tracker = makeTracker(manifest.tracker);
  const taskWorktree = taskWorktreeDir(wtRoot, project.name, id);
  const branch = taskBranch(manifest.names, id);
  // Read only: a project with no id yet has no task dirs, and close must not write the manifest.
  const projectId = manifest.id;
  const dir = projectId === undefined ? null : taskDir(tenboxHome, projectId, id);
  const { base } = manifest;
  const closeTarget = { mainDir: project.mainDir, taskWorktree, branch, base };
  const mergedOnGithub = await assertSafe(closeTarget, force);
  const pull = await pullBase(closeTarget, mergedOnGithub);
  const session = await stopSessions({ id, taskWorktree });
  const removed = await worktrees.remove({ project, taskWorktree, branch });
  if (dir !== null) await tasks.saveStatus(dir, TASK_STATE.closed);
  const status = await tasks.updateStatus({ id, title: undefined }, tracker, TASK_STATUS.done);
  const remote = await removeRemoteBranch(closeTarget, mergedOnGithub);
  if (projectId !== undefined) await events.send(taskClosed({ project: projectId, task: id }));
  return {
    ok: true,
    task: id,
    project: project.name,
    forced: force,
    pull: { base, state: pull },
    session: { state: session },
    worktree: { path: taskWorktree, state: removed.worktree },
    branch: { name: branch, state: removed.branch },
    remote_branch: { name: branch, state: remote },
    tracker: { kind: tracker.kind, status },
  };
}

/**
 * Throws before anything changes; true when GitHub said the PR is merged. `force` skips the
 * dirty, unmerged and merge-commit checks, not the one for the task worktree.
 */
async function assertSafe(target: CloseTarget, force: boolean): Promise<boolean> {
  await assertOutsideWorktree(target.taskWorktree);
  if (force) return false;
  await assertClean(target);
  return assertMerged(target);
}

/** The close removes the task worktree; a run inside it would end in a directory that is gone. */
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
  const exists = await files.isDir(target.taskWorktree);
  if (!exists) return;
  const dirty = await git.hasChanges(target.taskWorktree);
  if (!dirty) return;
  throw dirtyBeforeCloseError(target.taskWorktree);
}

/** Throws when the branch is not merged; true when GitHub said the PR is merged. */
async function assertMerged(target: CloseTarget): Promise<boolean> {
  const merge = await findMerge(target);
  if (merge.source === MERGE_SOURCE.unmerged) throw unmergedError(target.branch, target.base);
  if (merge.source === MERGE_SOURCE.git) return false;
  await assertNotMergeCommit(target, merge.commit);
  return true;
}

/** A squash or rebase merge has one parent; a merge commit counts when the head is in the base. */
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

/** Fetches `origin`; null when `head` is in `remote`, else why it is not known to be. */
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
  /** The merge commit GitHub reports; null when there is none. */
  commit: string | null;
}

const UNMERGED: Merge = { source: MERGE_SOURCE.unmerged, commit: null };
const MERGED_IN_GIT: Merge = { source: MERGE_SOURCE.git, commit: null };

/**
 * A MERGED PR at the branch head decides, else a test merge into the base; when either says
 * unmerged, a head in `origin/<base>` still counts as merged.
 */
async function findMerge(target: CloseTarget): Promise<Merge> {
  const { mainDir, branch, base } = target;
  await fastForwardBranch(target);
  const head = await git.findCommit(mainDir, `refs/heads/${branch}`);
  if (head === null) return MERGED_IN_GIT; // no local branch: nothing left to merge
  const pr = await gh.findPr(mainDir, branch);
  if (pr !== null && gh.isMergedAt(pr, head)) return githubMerge(pr.mergeCommit?.oid);
  if (pr === null) {
    const tested = await findTestMerge(target);
    if (tested.source !== MERGE_SOURCE.unmerged) return tested;
  }
  const notInBase = await headNotInBase(mainDir, head, `origin/${base}`);
  if (notInBase !== null) return UNMERGED;
  if (pr?.state === GH_STATE.merged) return githubMerge(pr.mergeCommit?.oid);
  return MERGED_IN_GIT;
}

function githubMerge(commit: string | undefined): Merge {
  return { source: MERGE_SOURCE.github, commit: commit ?? null };
}

/** A PR merged from another clone has a head the local branch lacks; a failure changes nothing. */
async function fastForwardBranch(target: CloseTarget): Promise<void> {
  const { mainDir, taskWorktree, branch } = target;
  const hasWorktree = await files.isDir(taskWorktree);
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

/** Moves the base of the main checkout to `origin`; a failure never stops the close. */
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

/** Runs after the tracker step; a failure never undoes the close. */
async function removeRemoteBranch(
  target: CloseTarget,
  mergedOnGithub: boolean,
): Promise<RemoteBranchState> {
  const { mainDir, branch } = target;
  if (!mergedOnGithub) return REMOTE_BRANCH_STATE.skipped;
  try {
    const exists = await git.remoteBranchExists(mainDir, branch);
    if (!exists) return REMOTE_BRANCH_STATE.skipped;
    await git.deleteRemoteBranch(mainDir, branch);
    return REMOTE_BRANCH_STATE.deleted;
  } catch (e) {
    return failedState(e);
  }
}

interface SessionTarget {
  id: TaskId;
  taskWorktree: string;
}

/** A `claude` that fails must not stop the close: the worktree and branch still go. */
async function stopSessions(target: SessionTarget): Promise<SessionState> {
  try {
    return await sessions.stop(target);
  } catch (e) {
    return failedState(e);
  }
}
