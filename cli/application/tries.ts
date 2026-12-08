import {
  type Compose,
  composeAddress,
  composeProjectName,
  composeWithImage,
  databaseFileInCopy,
  databaseFolder,
  tryImage,
} from "../../domain/compose.ts";
import { composeUnsupportedError } from "../../domain/errors/docker.ts";
import { errorMessage } from "../../domain/errors/index.ts";
import { noTryDatabaseError, tryCallError } from "../../domain/errors/tries.ts";
import type { EventTask } from "../../domain/events.ts";
import type { TaskId } from "../../domain/ids.ts";
import type { TryDatabase } from "../../domain/manifests.ts";
import { taskDirLink, tryComposeFile, tryDir } from "../../domain/taskDirs.ts";
import { docker } from "../infra/docker.ts";
import { env } from "../infra/env.ts";
import { files } from "../infra/files.ts";
import { git } from "../infra/git.ts";
import { http, type PlainAnswer } from "../infra/http.ts";
import { sqlite } from "../infra/sqlite.ts";
import { composes } from "./composes.ts";
import { projects } from "./projects.ts";

export const tries = {
  buildImage,
  startRuntime,
  stopRuntime,
  findAddress,
  findDatabase,
  findGuide,
  queryDatabase,
  readLogs,
  callProject,
  ensureDir,
  removeDir,
};

const COMPOSE_FILE = "compose.yaml";
const GUIDE_FILE = "docs/try.md";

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
  const project = await composeProjectOf(target);
  await docker.composeDown(project);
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
  return composes.ofYaml(text);
}

async function findDatabase(target: TryTarget): Promise<TryDatabase | null> {
  const { manifest } = await projects.get(target.taskWorktree);
  return manifest.try?.database ?? null;
}

function findGuide(target: TryTarget): Promise<string | null> {
  return git.findFileAt(target.taskWorktree, target.sha, GUIDE_FILE);
}

interface DatabaseQuery {
  target: TryTarget;
  sql: string;
}

async function queryDatabase(query: DatabaseQuery): Promise<unknown[]> {
  const { target, sql } = query;
  const database = await findDatabase(target);
  if (database === null) throw noTryDatabaseError();
  const project = await composeProjectOf(target);
  const copyDir = await files.makeTempDir("tenbox-try-db-");
  try {
    await docker.composeCopy({
      project,
      service: database.service,
      from: databaseFolder(database),
      to: copyDir,
    });
    return sqlite.query(databaseFileInCopy(copyDir, database), sql);
  } finally {
    await files.remove(copyDir);
  }
}

interface LogsQuery {
  target: TryTarget;
  since: string | undefined;
}

async function readLogs(query: LogsQuery): Promise<string[]> {
  const { target, since } = query;
  const project = await composeProjectOf(target);
  const text = await docker.composeLogs({ project, since });
  return text.split("\n").filter((line) => line.length > 0);
}

async function composeProjectOf(target: TryTarget): Promise<string> {
  const { project } = await projects.get(target.taskWorktree);
  return composeProjectName({ project: project.name, task: target.id });
}

export interface ProjectRequest {
  method: string;
  path: string;
  headers: Record<string, string>;
  body: string | null;
}

interface ProjectCall {
  target: TryTarget;
  request: ProjectRequest;
}

async function callProject(projectCall: ProjectCall): Promise<PlainAnswer> {
  const { target, request } = projectCall;
  const address = await findAddress(target);
  try {
    return await http.call({ ...request, url: `${address}${request.path}` });
  } catch (e) {
    throw tryCallError(errorMessage(e));
  }
}
