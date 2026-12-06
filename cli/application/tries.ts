import {
  type Compose,
  composeAddress,
  composeOf,
  composeProjectName,
  composeWithImage,
  tryImage,
} from "../../domain/compose.ts";
import { composeUnsupportedError } from "../../domain/errors/docker.ts";
import { errorMessage } from "../../domain/errors/index.ts";
import type { EventTask } from "../../domain/events.ts";
import type { TaskId } from "../../domain/ids.ts";
import { taskDirLink, tryComposeFile, tryDir } from "../../domain/taskDirs.ts";
import { docker } from "../infra/docker.ts";
import { env } from "../infra/env.ts";
import { files } from "../infra/files.ts";
import { git } from "../infra/git.ts";
import { projects } from "./projects.ts";

export const tries = {
  buildImage,
  startRuntime,
  stopRuntime,
  findAddress,
  ensureDir,
  removeDir,
};

const COMPOSE_FILE = "compose.yaml";

interface BuildImageInput {
  cwd: string;
  project: string;
  sha: string;
}

async function buildImage(input: BuildImageInput): Promise<void> {
  const { cwd, project, sha } = input;
  await docker.build({ cwd, tag: tryImage({ project, sha }) });
}

export interface TryTarget {
  id: TaskId;
  sha: string;
  taskWorktree: string;
}

async function startRuntime(target: TryTarget): Promise<string> {
  const { id, sha, taskWorktree } = target;
  const { project } = await projects.get(taskWorktree);
  const compose = await readCompose(target);
  const address = composeAddress(compose);
  const file = tryComposeFile(taskDirLink(taskWorktree), sha);
  await stopRuntime(target);
  await files.writeJson(file, composeWithImage(compose, tryImage({ project: project.name, sha })));
  await docker.composeUp({
    project: composeProjectName({ project: project.name, task: id }),
    file,
  });
  return address;
}

async function stopRuntime(target: TryTarget): Promise<void> {
  const { project } = await projects.get(target.taskWorktree);
  await docker.composeDown(composeProjectName({ project: project.name, task: target.id }));
}

async function ensureDir(task: EventTask): Promise<string> {
  const dir = tryDir(env().tenboxHome, task.project, task.task);
  await files.mkdir(dir);
  return dir;
}

async function removeDir(task: EventTask): Promise<void> {
  await files.remove(tryDir(env().tenboxHome, task.project, task.task));
}

async function findAddress(target: TryTarget): Promise<string> {
  const compose = await readCompose(target);
  return composeAddress(compose);
}

async function readCompose(target: TryTarget): Promise<Compose> {
  const { sha, taskWorktree } = target;
  const text = await git.findFileAt(taskWorktree, sha, COMPOSE_FILE);
  if (text === null) throw composeUnsupportedError([`${COMPOSE_FILE} is not in ${sha}`]);
  return composeOf(parseYaml(text));
}

function parseYaml(text: string): unknown {
  try {
    return Bun.YAML.parse(text);
  } catch (e) {
    throw composeUnsupportedError([errorMessage(e)]);
  }
}
