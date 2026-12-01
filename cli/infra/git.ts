import path from "node:path";
import { gitFailedError } from "../../domain/errors/git.ts";
import type { TenboxError } from "../../domain/errors/index.ts";
import { files } from "./files.ts";
import { type ProcessResult, processes } from "./processes.ts";

interface AddWorktreeInput {
  mainDir: string;
  path: string;
  branch: string;
  /** Where a new branch starts; an existing branch is checked out as it is. */
  base: string;
}

/** The git commands Tenbox uses, by name; `run` is for tests that build a repository. */
export const git = {
  run,
  findHead,
  findMergeBase,
  findTopLevel,
  findBranch,
  findCommonDir,
  findCommit,
  refExists,
  branchExists,
  addWorktree,
  removeWorktree,
  pruneWorktrees,
  deleteBranch,
  hasChanges,
  isMerged,
  listMergeConflicts,
  isAncestor,
  push,
  pull,
  remoteBranchExists,
  findRemoteUrl,
  deleteRemoteBranch,
  fetch,
  fastForwardBranch,
  addDetachedWorktree,
  ensureExcludes,
  hasFileChanges,
};

const GIT_LOCALE = "C";
const NOT_A_REPOSITORY = "not a git repository";

/** Decides from a failed git result whether it is the expected "not found" answer. */
type IsNotFound = (result: ProcessResult) => boolean;

/** `git remote get-url` exits 2 for a remote that is not set. */
const NO_REMOTE_CODE = 2;

const exitedWithOne: IsNotFound = (result) => result.code === 1;
const outsideRepository: IsNotFound = (result) => result.stderr.includes(NOT_A_REPOSITORY);

/** English messages in any locale, so `outsideRepository` can match git's stderr. */
function runRaw(args: string[], cwd: string): Promise<ProcessResult> {
  return processes.run(["git", ...args], { cwd, env: { LC_ALL: GIT_LOCALE } });
}

function gitError(args: string[], result: ProcessResult): TenboxError {
  const reason = result.stderr.trim() || result.stdout.trim();
  return gitFailedError(args, reason);
}

/** Trimmed stdout; throws on a non-zero exit. */
async function run(args: string[], cwd: string): Promise<string> {
  const result = await runRaw(args, cwd);
  if (result.code !== 0) throw gitError(args, result);
  return result.stdout.trim();
}

/** Trimmed stdout, or null when `isNotFound` accepts the failure; any other failure throws. */
async function find(args: string[], cwd: string, isNotFound: IsNotFound): Promise<string | null> {
  const result = await runRaw(args, cwd);
  if (result.code === 0) return result.stdout.trim();
  if (isNotFound(result)) return null;
  throw gitError(args, result);
}

function findHead(dir: string): Promise<string | null> {
  return find(["rev-parse", "--verify", "--quiet", "HEAD"], dir, exitedWithOne);
}

/** Null when HEAD and `ref` have no common ancestor. */
function findMergeBase(dir: string, ref: string): Promise<string | null> {
  return find(["merge-base", "HEAD", ref], dir, exitedWithOne);
}

/** The root of the checkout that contains `dir`. */
function findTopLevel(dir: string): Promise<string | null> {
  return find(["rev-parse", "--show-toplevel"], dir, outsideRepository);
}

/** Null on a detached HEAD. */
function findBranch(dir: string): Promise<string | null> {
  return find(["symbolic-ref", "--quiet", "--short", "HEAD"], dir, exitedWithOne);
}

/** The `.git` directory every worktree of the repository shares, as an absolute path. */
async function findCommonDir(dir: string): Promise<string | null> {
  const common = await find(["rev-parse", "--git-common-dir"], dir, outsideRepository);
  return common === null ? null : path.resolve(dir, common);
}

/** The sha of `ref`, or null when it does not exist. */
function findCommit(dir: string, ref: string): Promise<string | null> {
  return find(["rev-parse", "--verify", "--quiet", ref], dir, exitedWithOne);
}

async function refExists(dir: string, ref: string): Promise<boolean> {
  const sha = await findCommit(dir, ref);
  return sha !== null;
}

function branchExists(dir: string, branch: string): Promise<boolean> {
  return refExists(dir, `refs/heads/${branch}`);
}

async function addWorktree(input: AddWorktreeInput): Promise<void> {
  const { mainDir, branch, base } = input;
  const exists = await branchExists(mainDir, branch);
  const args = exists ? [input.path, branch] : ["-b", branch, input.path, base];
  await run(["worktree", "add", ...args], mainDir);
}

/** Removes the worktree with whatever is in it; the caller checked for changes first. */
async function removeWorktree(mainDir: string, worktree: string): Promise<void> {
  await run(["worktree", "remove", "--force", worktree], mainDir);
}

/** Forgets worktrees whose folder is gone, so their branches can be deleted. */
async function pruneWorktrees(mainDir: string): Promise<void> {
  await run(["worktree", "prune"], mainDir);
}

/** Deletes the branch even when it is not merged; the caller checked that first. */
async function deleteBranch(mainDir: string, branch: string): Promise<void> {
  await run(["branch", "-D", branch], mainDir);
}

/** Modified, staged and untracked files count; paths in `info/exclude` do not. */
async function hasChanges(dir: string): Promise<boolean> {
  const status = await run(["status", "--porcelain"], dir);
  return status !== "";
}

/** True when merging `branch` into `base` would change nothing, e.g. after a squash merge. */
async function isMerged(dir: string, base: string, branch: string): Promise<boolean> {
  const mergedTree = await find(["merge-tree", "--write-tree", base, branch], dir, exitedWithOne);
  if (mergedTree === null) return false;
  const baseTree = await run(["rev-parse", `${base}^{tree}`], dir);
  return mergedTree.split("\n")[0] === baseTree;
}

/** The files that conflict when `branch` is merged into `base`; empty for a clean merge. */
async function listMergeConflicts(dir: string, base: string, branch: string): Promise<string[]> {
  const args = ["merge-tree", "--write-tree", "--name-only", "--no-messages", base, branch];
  const result = await runRaw(args, dir);
  if (result.code === 0) return [];
  if (result.code !== 1) throw gitError(args, result);
  return result.stdout.trim().split("\n").slice(1).filter(Boolean);
}

/** True when `commit` is reachable from `ref`; exit 1 of `merge-base --is-ancestor` means no. */
async function isAncestor(dir: string, commit: string, ref: string): Promise<boolean> {
  const found = await find(["merge-base", "--is-ancestor", commit, ref], dir, exitedWithOne);
  return found !== null;
}

/** Pushes the branch to `origin` and sets it as the upstream. A rejected push throws. */
async function push(dir: string, branch: string): Promise<void> {
  await run(["push", "-u", "origin", branch], dir);
}

/** Moves the checked-out `base` of `dir` to `origin/<base>`; throws unless it is a fast-forward. */
async function pull(dir: string, base: string): Promise<void> {
  await run(["pull", "--quiet", "--ff-only", "origin", base], dir);
}

/** The URL of `origin`; null without that remote. */
function findRemoteUrl(dir: string): Promise<string | null> {
  return find(["remote", "get-url", "origin"], dir, (result) => result.code === NO_REMOTE_CODE);
}

async function remoteBranchExists(dir: string, branch: string): Promise<boolean> {
  const out = await run(["ls-remote", "--heads", "origin", `refs/heads/${branch}`], dir);
  return out !== "";
}

async function deleteRemoteBranch(dir: string, branch: string): Promise<void> {
  await run(["push", "origin", "--delete", branch], dir);
}

/** Updates the remote-tracking branches of `origin`; nothing local moves. */
async function fetch(dir: string): Promise<void> {
  await run(["fetch", "--quiet", "origin"], dir);
}

/**
 * Fetches `origin/<branch>` in `dir` and moves the local branch to it when that is a
 * fast-forward. A branch that is ahead, diverged or has no remote branch stays. When `dir` has
 * the branch checked out, its files move too.
 */
async function fastForwardBranch(dir: string, branch: string): Promise<void> {
  await run(["fetch", "--quiet", "origin", branch], dir);
  const fetched = await run(["rev-parse", "FETCH_HEAD"], dir);
  const remote = fetched.trim();
  const local = await findCommit(dir, `refs/heads/${branch}`);
  if (local === null || local === remote) return;
  const behind = await isAncestor(dir, local, remote);
  if (!behind) return;
  const current = await findBranch(dir);
  if (current === branch) await run(["merge", "--ff-only", "--quiet", remote], dir);
  else await run(["update-ref", `refs/heads/${branch}`, remote, local], dir);
}

/** A worktree with no branch, checked out at `ref`. */
async function addDetachedWorktree(mainDir: string, worktree: string, ref: string): Promise<void> {
  await run(["worktree", "add", "--detach", worktree, ref], mainDir);
}

/** Adds the missing patterns to `<commonDir>/info/exclude`; returns the ones added. */
async function ensureExcludes(commonDir: string, patterns: readonly string[]): Promise<string[]> {
  const file = path.join(commonDir, "info", "exclude");
  const text = await files.read(file);
  const current = text ?? "";
  const added = patterns.filter((p) => !current.split("\n").includes(p));
  if (added.length === 0) return added;
  const separator = current === "" || current.endsWith("\n") ? "" : "\n";
  await files.write(file, `${current}${separator}${added.join("\n")}\n`);
  return added;
}

/** Modified, staged or untracked: any change to `file` in the working tree. */
async function hasFileChanges(dir: string, file: string): Promise<boolean> {
  const status = await run(["status", "--porcelain", "--", file], dir);
  return status !== "";
}
