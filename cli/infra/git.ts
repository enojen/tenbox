import path from "node:path";
import { gitFailedError } from "../../domain/errors/git.ts";
import type { TenboxError } from "../../domain/errors/index.ts";
import { type Author, authorOfIdent } from "../../domain/runs.ts";
import { files } from "./files.ts";
import { type ProcessResult, processes } from "./processes.ts";

interface AddWorktreeInput {
  mainDir: string;
  path: string;
  branch: string;
  base: string;
}

export const git = {
  run,
  getAuthor,
  findTopLevel,
  isWorktreeRoot,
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
  pull,
  pullCurrentBranch,
  remoteBranchExists,
  findRemoteUrl,
  deleteRemoteBranch,
  pushBranch,
  fetch,
  fastForwardBranch,
  ensureExcludes,
  hasFileChanges,
  changedFiles,
  cloneAt,
  findFileAt,
};

const GIT_LOCALE = "C";
const NOT_A_REPOSITORY = "not a git repository";

type IsNotFound = (result: ProcessResult) => boolean;

const NO_REMOTE_EXIT_CODE = 2;

const exitedWithOne: IsNotFound = (result) => result.exitCode === 1;
const outsideRepository: IsNotFound = (result) => result.stderr.includes(NOT_A_REPOSITORY);

function runRaw(args: string[], cwd: string): Promise<ProcessResult> {
  return processes.run(["git", ...args], { cwd, env: { LC_ALL: GIT_LOCALE } });
}

function gitError(args: string[], result: ProcessResult): TenboxError {
  const reason = result.stderr.trim() || result.stdout.trim();
  return gitFailedError(args, reason);
}

async function run(args: string[], cwd: string): Promise<string> {
  const result = await runRaw(args, cwd);
  if (result.exitCode !== 0) throw gitError(args, result);
  return result.stdout.trim();
}

async function find(args: string[], cwd: string, isNotFound: IsNotFound): Promise<string | null> {
  const result = await runRaw(args, cwd);
  if (result.exitCode === 0) return result.stdout.trim();
  if (isNotFound(result)) return null;
  throw gitError(args, result);
}

async function getAuthor(cwd: string): Promise<Author> {
  const args = ["var", "GIT_AUTHOR_IDENT"];
  const result = await runRaw(args, cwd);
  if (result.exitCode !== 0) return await getAuthorOfLastCommit(cwd);
  const author = authorOfIdent(result.stdout.trim());
  if (author === null) throw gitFailedError(args, "no author name and email");
  return author;
}

async function getAuthorOfLastCommit(cwd: string): Promise<Author> {
  const args = ["log", "-1", "--format=%an <%ae> 0 +0000"];
  const ident = await run(args, cwd);
  const author = authorOfIdent(ident);
  if (author === null) throw gitFailedError(args, "no author name and email");
  return author;
}

function findTopLevel(dir: string): Promise<string | null> {
  return find(["rev-parse", "--show-toplevel"], dir, outsideRepository);
}

async function isWorktreeRoot(dir: string): Promise<boolean> {
  const exists = await files.isDir(dir);
  if (!exists) return false;
  const top = await findTopLevel(dir);
  if (top === null) return false;
  const real = await files.realPath(dir);
  return top === real;
}

function findBranch(dir: string): Promise<string | null> {
  return find(["symbolic-ref", "--quiet", "--short", "HEAD"], dir, exitedWithOne);
}

async function findCommonDir(dir: string): Promise<string | null> {
  const common = await find(["rev-parse", "--git-common-dir"], dir, outsideRepository);
  return common === null ? null : path.resolve(dir, common);
}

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

async function removeWorktree(mainDir: string, worktree: string): Promise<void> {
  await run(["worktree", "remove", "--force", worktree], mainDir);
}

async function pruneWorktrees(mainDir: string): Promise<void> {
  await run(["worktree", "prune"], mainDir);
}

async function deleteBranch(mainDir: string, branch: string): Promise<void> {
  await run(["branch", "-D", branch], mainDir);
}

async function hasChanges(dir: string): Promise<boolean> {
  const status = await run(["status", "--porcelain"], dir);
  return status !== "";
}

async function isAncestor(dir: string, commit: string, ref: string): Promise<boolean> {
  const found = await find(["merge-base", "--is-ancestor", commit, ref], dir, exitedWithOne);
  return found !== null;
}

async function pull(dir: string, base: string): Promise<void> {
  await run(["pull", "--quiet", "--ff-only", "origin", base], dir);
}

async function pullCurrentBranch(dir: string): Promise<void> {
  await run(["pull", "--quiet", "--ff-only"], dir);
}

function findRemoteUrl(dir: string): Promise<string | null> {
  return find(
    ["remote", "get-url", "origin"],
    dir,
    (result) => result.exitCode === NO_REMOTE_EXIT_CODE,
  );
}

async function remoteBranchExists(dir: string, branch: string): Promise<boolean> {
  const out = await run(["ls-remote", "--heads", "origin", `refs/heads/${branch}`], dir);
  return out !== "";
}

async function deleteRemoteBranch(dir: string, branch: string): Promise<void> {
  await run(["push", "origin", "--delete", branch], dir);
}

async function pushBranch(dir: string, branch: string): Promise<void> {
  await run(["push", "origin", branch], dir);
}

interface CloneAtInput {
  source: string;
  dir: string;
  sha: string;
}

async function cloneAt(input: CloneAtInput): Promise<void> {
  const { source, dir, sha } = input;
  await run(["clone", "--quiet", "--no-checkout", source, dir], source);
  await run(["checkout", "--quiet", "--detach", sha], dir);
}

async function findFileAt(dir: string, sha: string, file: string): Promise<string | null> {
  const exists = await refExists(dir, `${sha}:${file}`);
  if (!exists) return null;
  const result = await runRaw(["show", `${sha}:${file}`], dir);
  if (result.exitCode !== 0) throw gitError(["show", `${sha}:${file}`], result);
  return result.stdout;
}

async function fetch(dir: string): Promise<void> {
  await run(["fetch", "--quiet", "origin"], dir);
}

async function fastForwardBranch(dir: string, branch: string): Promise<void> {
  await run(["fetch", "--quiet", "origin", branch], dir);
  const remote = await run(["rev-parse", "FETCH_HEAD"], dir);
  const local = await findCommit(dir, `refs/heads/${branch}`);
  if (local === null || local === remote) return;
  const behind = await isAncestor(dir, local, remote);
  if (!behind) return;
  const current = await findBranch(dir);
  if (current === branch) await run(["merge", "--ff-only", "--quiet", remote], dir);
  else await run(["update-ref", `refs/heads/${branch}`, remote, local], dir);
}

async function ensureExcludes(commonDir: string, patterns: readonly string[]): Promise<string[]> {
  const file = path.join(commonDir, "info", "exclude");
  const text = await files.read(file);
  const current = text ?? "";
  const lines = current.split("\n");
  const added = patterns.filter((p) => !lines.includes(p));
  if (added.length === 0) return added;
  const separator = current === "" || current.endsWith("\n") ? "" : "\n";
  await files.write(file, `${current}${separator}${added.join("\n")}\n`);
  return added;
}

async function hasFileChanges(dir: string, file: string): Promise<boolean> {
  const status = await run(["status", "--porcelain", "--", file], dir);
  return status !== "";
}

async function changedFiles(dir: string, base: string): Promise<string[]> {
  const committed = await run(["diff", "--name-only", `${base}...HEAD`], dir);
  const uncommitted = await run(["diff", "--name-only", "HEAD"], dir);
  const untracked = await run(["ls-files", "--others", "--exclude-standard"], dir);
  const names = [committed, uncommitted, untracked].flatMap((text) => text.split("\n"));
  return [...new Set(names.filter((name) => name !== ""))];
}
