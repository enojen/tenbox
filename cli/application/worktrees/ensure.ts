import path from "node:path";
import { errorMessage } from "../../../domain/errors/index.ts";
import { noBaseError, notWorktreeError } from "../../../domain/errors/worktrees.ts";
import type { Project } from "../../../domain/projects.ts";
import { taskDirLink } from "../../../domain/taskDirs.ts";
import { EXCLUDED_PATTERNS } from "../../../domain/worktrees.ts";
import { files } from "../../infra/files.ts";
import { git } from "../../infra/git.ts";
import { log } from "../../infra/log.ts";

interface WorktreeInput {
  project: Project;
  taskWorktree: string;
  taskDir: string;
  branch: string;
  base: string;
  resume: boolean;
}

export async function ensure(input: WorktreeInput): Promise<boolean> {
  const { project } = input;
  const created = await addOrReuse(input);
  await ensureLink(taskDirLink(input.taskWorktree), input.taskDir);
  await git.ensureExcludes(project.commonDir, EXCLUDED_PATTERNS);
  return created;
}

async function addOrReuse(input: WorktreeInput): Promise<boolean> {
  const { project, taskWorktree, branch, base, resume } = input;
  const exists = await files.isDir(taskWorktree);
  if (exists) {
    await assertWorktree(taskWorktree);
    log(`tenbox start: worktree ${taskWorktree} exists, reusing it`);
    return false;
  }
  if (!resume) await fastForwardBase(project.mainDir, base);
  const baseExists = await git.refExists(project.mainDir, `${base}^{commit}`);
  if (!baseExists) throw noBaseError(base);
  await files.mkdir(path.dirname(taskWorktree));
  await git.addWorktree({ mainDir: project.mainDir, path: taskWorktree, branch, base });
  log(`tenbox start: worktree ${taskWorktree} on ${branch} from ${base}`);
  return true;
}

async function assertWorktree(taskWorktree: string): Promise<void> {
  const top = await git.findTopLevel(taskWorktree);
  const real = await files.realPath(taskWorktree);
  if (top === real) return;
  throw notWorktreeError(taskWorktree);
}

async function ensureLink(link: string, taskDir: string): Promise<void> {
  const target = await files.readLink(link);
  if (target !== null) {
    await files.mkdir(path.resolve(path.dirname(link), target));
    return;
  }
  const isDir = await files.isDir(link);
  if (isDir) return;
  await files.mkdir(taskDir);
  await files.symlink(taskDir, link);
}

async function fastForwardBase(mainDir: string, base: string): Promise<void> {
  const origin = await git.findRemoteUrl(mainDir);
  if (origin === null) return;
  try {
    await git.fastForwardBranch(mainDir, base);
  } catch (e) {
    log(
      `tenbox start: git fetch origin ${base} failed (${errorMessage(e)}), using the local ${base}`,
    );
  }
}
