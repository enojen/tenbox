import { TenboxError } from "../../domain/errors/index.ts";
import { taskInProgressError } from "../../domain/errors/tasks.ts";
import { taskStarted } from "../../domain/events.ts";
import type { TaskId } from "../../domain/ids.ts";
import type { Manifest } from "../../domain/manifests.ts";
import { PLUGIN_AGENT, sessionName, WORKER_PROMPT_COMMAND } from "../../domain/sessions.ts";
import { taskDir } from "../../domain/taskDirs.ts";
import { taskBranch, taskWorktreeDir } from "../../domain/worktrees.ts";
import { events } from "../application/events.ts";
import { manifests } from "../application/manifests.ts";
import { projects } from "../application/projects.ts";
import { sessions } from "../application/sessions.ts";
import { setups } from "../application/setups.ts";
import { worktrees } from "../application/worktrees/index.ts";
import type { ClaudeStart } from "../infra/claude/background.ts";
import { env } from "../infra/env.ts";
import { files } from "../infra/files.ts";
import { git } from "../infra/git.ts";
import { log } from "../infra/log.ts";
import type { StartResult } from "./results.ts";

export interface StartInput {
  id: TaskId;
  base: string | undefined;
  claude: boolean;
  setup: boolean;
  force: boolean;
}

export async function startTask(input: StartInput): Promise<StartResult> {
  const { id } = input;
  const { project, manifest } = await projects.get(env().cwd);
  const projectId = await manifests.ensureId(project.mainDir);
  const base = input.base ?? manifest.base;
  await manifests.assertCommitted(project.mainDir, base);
  const taskWorktree = taskWorktreeDir(env().wtRoot, project.name, id);
  const branch = taskBranch(manifest.names, id);
  const { tenboxHome } = env();
  const dir = taskDir(tenboxHome, projectId, id);
  if (!input.force)
    await assertNotInProgress({ id, mainDir: project.mainDir, taskWorktree, branch });
  const created = await worktrees.ensure({ project, taskWorktree, taskDir: dir, branch, base });
  const setup = await setups.run({
    taskWorktree,
    command: manifest.setup,
    wanted: input.setup,
  });
  const body = taskStarted({ project: projectId, task: id, branch, base });
  await events.save({ taskDir: dir, body });
  const claude = await sessions.ensure({
    target: { id, taskWorktree },
    start: claudeStart({ manifest, taskDir: dir, id }),
    enabled: input.claude,
  });
  return {
    ok: true,
    task: id,
    project: project.name,
    worktree: taskWorktree,
    branch,
    base,
    created,
    setup,
    claude,
  };
}

export interface ClaudeStartInput {
  manifest: Manifest;
  taskDir: string;
  id: TaskId;
}

export function claudeStart(input: ClaudeStartInput): ClaudeStart {
  const { manifest, taskDir, id } = input;
  return {
    model: manifest.model,
    addDir: taskDir,
    pluginDir: env().tenboxRoot,
    agent: PLUGIN_AGENT.worker,
    name: sessionName(manifest.names, id),
    prompt: `${WORKER_PROMPT_COMMAND} ${id}`,
  };
}

interface ProgressTarget {
  id: TaskId;
  mainDir: string;
  taskWorktree: string;
  branch: string;
}

async function assertNotInProgress(target: ProgressTarget): Promise<void> {
  const { id, mainDir, taskWorktree, branch } = target;
  const exists = await files.isDir(taskWorktree);
  if (exists) return;
  const origin = await git.findRemoteUrl(mainDir);
  if (origin === null) return;
  const onOrigin = await findOnOrigin(mainDir, branch);
  if (!onOrigin) return;
  throw taskInProgressError(id, branch);
}

async function findOnOrigin(mainDir: string, branch: string): Promise<boolean> {
  try {
    return await git.remoteBranchExists(mainDir, branch);
  } catch (e) {
    if (!(e instanceof TenboxError)) throw e;
    log(`tenbox start: git ls-remote origin ${branch} failed (${e.message}), not checked`);
    return false;
  }
}
