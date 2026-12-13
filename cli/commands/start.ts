import { TenboxError } from "../../domain/errors/index.ts";
import { taskInProgressError } from "../../domain/errors/tasks.ts";
import { runsOnCluster, type TaskState, taskStarted } from "../../domain/events.ts";
import type { TaskId } from "../../domain/ids.ts";
import { hasFullChecks, type Manifest } from "../../domain/manifests.ts";
import { PLUGIN_AGENT, sessionName, WORKER_PROMPT_COMMAND } from "../../domain/sessions.ts";
import { taskDir } from "../../domain/taskDirs.ts";
import { taskBranch, taskWorktreeDir } from "../../domain/worktrees.ts";
import { events } from "../application/events.ts";
import { lanes } from "../application/lanes.ts";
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
import { tenport } from "../infra/tenport.ts";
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
  const { tenboxHome } = env();
  const dir = taskDir(tenboxHome, projectId, id);
  const fullChecks = hasFullChecks(manifest);
  const { state } = await tenport.getTaskState({ project: projectId, task: id, fullChecks });
  const startedBase = state.base ?? null;
  const alreadyStarted = startedBase !== null;
  if (!alreadyStarted && !input.force)
    await lanes.assertNotWaiting({ project: projectId, task: id });
  const base = input.base ?? startedBase ?? manifest.base;
  await manifests.assertCommitted(project.mainDir, base);
  const taskWorktree = taskWorktreeDir(env().wtRoot, project.name, id);
  const branch = taskBranch(manifest.names, id);
  const resume = await findResume({
    id,
    mainDir: project.mainDir,
    taskWorktree,
    branch,
    state,
    force: input.force,
  });
  if (resume) await git.fetch(project.mainDir);
  const created = await worktrees.ensure({
    project,
    taskWorktree,
    taskDir: dir,
    branch,
    base: resume ? `origin/${branch}` : base,
    resume,
  });
  const setup = await setups.run({
    taskWorktree,
    command: manifest.setup,
    wanted: input.setup,
  });
  if (!alreadyStarted) {
    const { title, url } = await tenport.getTask({ project: projectId, task: id });
    const body = taskStarted({ project: projectId, task: id, branch, base, title, url });
    await events.save(body);
  }
  const agent = await sessions.ensure({
    target: { dir: taskWorktree },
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
    agent,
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

interface ResumeTarget {
  id: TaskId;
  mainDir: string;
  taskWorktree: string;
  branch: string;
  state: TaskState;
  force: boolean;
}

async function findResume(target: ResumeTarget): Promise<boolean> {
  const { id, mainDir, taskWorktree, branch, state, force } = target;
  const exists = await files.isDir(taskWorktree);
  if (exists) return false;
  const origin = await git.findRemoteUrl(mainDir);
  if (origin === null) return false;
  const onOrigin = await findOnOrigin(mainDir, branch);
  if (!onOrigin) return false;
  if (runsOnCluster(state)) return true;
  if (force) return false;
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
