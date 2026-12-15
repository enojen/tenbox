import path from "node:path";
import {
  type Compose,
  composeAddress,
  composeHasBuild,
  composeProjectName,
  frontServiceName,
  TRY_SIDECAR,
  tryCompose,
  tryImage,
} from "../../domain/compose.ts";
import { composeUnsupportedError } from "../../domain/errors/docker.ts";
import { errorMessage } from "../../domain/errors/index.ts";
import { manifestError } from "../../domain/errors/manifests.ts";
import { tryRecordsError, trySidecarError } from "../../domain/errors/tries.ts";
import type { EventTask } from "../../domain/events.ts";
import type { TaskId } from "../../domain/ids.ts";
import { hasTryRuntime, type Manifest, type TryDatabase } from "../../domain/manifests.ts";
import { taskDirLink, tryComposeFile, tryDir, tryScenarioFile } from "../../domain/taskDirs.ts";
import {
  explainQuery,
  planDetailsOf,
  readSidecarRecords,
  readStartedScenario,
  type SidecarRecord,
  withoutTenboxQueries,
} from "../../domain/tries.ts";
import { elapsedMs } from "../infra/clock.ts";
import { docker } from "../infra/docker.ts";
import { env } from "../infra/env.ts";
import { files } from "../infra/files.ts";
import { git } from "../infra/git.ts";
import { HTTP_STATUS, http, type PlainAnswer, type PlainRequest } from "../infra/http.ts";
import { processes } from "../infra/processes.ts";
import { composes } from "./composes.ts";
import { manifests } from "./manifests.ts";
import { projects } from "./projects.ts";

export const tries = {
  buildImage,
  hasBuildService,
  hasRuntime,
  startRuntime,
  stopRuntime,
  findAddress,
  findDatabase,
  findGuide,
  findSidecarAddress,
  takeRecords,
  readQueryPlans,
  startScenario,
  findScenario,
  runCommand,
  readLogs,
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

async function hasBuildService(cwd: string): Promise<boolean> {
  const text = await files.read(path.join(cwd, COMPOSE_FILE));
  if (text === null) return true;
  return composeHasBuild(composes.ofYaml(text));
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

async function startRuntime(target: TryTarget): Promise<string | null> {
  const runtime = await hasRuntime(target);
  if (!runtime) return null;
  const { id, sha, taskWorktree } = target;
  const { project } = await projects.get(taskWorktree);
  const compose = await readCompose(target);
  const service = await findService(target);
  const address = composeAddress(compose, service);
  const file = tryComposeFile(taskDirLink(taskWorktree), sha);
  const image = tryImage({ project: project.name, sha });
  const database = await findDatabase(target);
  await stopRuntime(target);
  const sidecarImage = TRY_SIDECAR.image;
  await files.writeJson(file, tryCompose({ compose, service, image, sidecarImage, database }));
  await docker.composeUp({
    project: composeProjectName({ project: project.name, task: id }),
    file,
  });
  return address;
}

async function stopRuntime(target: TryTarget): Promise<void> {
  const runtime = await hasRuntime(target);
  if (!runtime) return;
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

async function findAddress(target: TryTarget): Promise<string | null> {
  const { tryRuntime } = env();
  if (tryRuntime !== null) return tryRuntime.address;
  const runtime = await hasRuntime(target);
  if (!runtime) return null;
  const compose = await readCompose(target);
  const service = await findService(target);
  return composeAddress(compose, service);
}

async function readCompose(target: TryTarget): Promise<Compose> {
  const { sha, taskWorktree } = target;
  const text = await git.findFileAt(taskWorktree, sha, COMPOSE_FILE);
  if (text === null) throw composeUnsupportedError([`${COMPOSE_FILE} is not in ${sha}`]);
  return composes.ofYaml(text);
}

async function findDatabase(target: TryTarget): Promise<TryDatabase | null> {
  const manifest = await manifestOf(target);
  return manifest.try?.database ?? null;
}

async function findService(target: TryTarget): Promise<string | null> {
  const manifest = await manifestOf(target);
  return manifest.try?.service ?? null;
}

async function hasRuntime(target: TryTarget): Promise<boolean> {
  const manifest = await manifestOf(target);
  return hasTryRuntime(manifest);
}

async function manifestOf(target: TryTarget): Promise<Manifest> {
  const { project } = await projects.get(target.taskWorktree);
  return manifests.get(project.mainDir, target.taskWorktree);
}

function findGuide(target: TryTarget): Promise<string | null> {
  return git.findFileAt(target.taskWorktree, target.sha, GUIDE_FILE);
}

async function findSidecarAddress(target: TryTarget): Promise<string | null> {
  const { tryRuntime } = env();
  if (tryRuntime !== null) return tryRuntime.sidecar;
  const runtime = await hasRuntime(target);
  if (!runtime) return null;
  const compose = await readCompose(target);
  const project = await composeProjectOf(target);
  const tryService = await findService(target);
  const service = frontServiceName(compose, tryService);
  const published = await docker.composePort({ project, service, port: TRY_SIDECAR.port });
  return `http://${published}`;
}

async function takeRecords(target: TryTarget): Promise<SidecarRecord[]> {
  const address = await findSidecarAddress(target);
  if (address === null) return [];
  const text = await readRecords(address);
  return withoutTenboxQueries(readSidecarRecords(text));
}

async function readQueryPlans(target: TryTarget, sqls: string[]): Promise<string[][]> {
  if (sqls.length === 0) return [];
  const address = await findSidecarAddress(target);
  if (address === null) return [];
  const plans: string[][] = [];
  for (const sql of sqls) {
    const plan = await readQueryPlan(address, sql);
    plans.push(plan);
  }
  return plans;
}

async function readQueryPlan(address: string, sql: string): Promise<string[]> {
  const headers = { "Content-Type": "application/json" };
  const body = JSON.stringify({ sql: explainQuery(sql) });
  const answer = await callSidecar({ url: `${address}/db`, method: "POST", headers, body });
  return planDetailsOf(answer.text);
}

async function readRecords(address: string): Promise<string> {
  const request = { url: `${address}/records`, method: "GET", headers: {}, body: null };
  try {
    const answer = await http.call(request);
    return answer.text;
  } catch (e) {
    throw tryRecordsError(errorMessage(e));
  }
}

interface ScenarioStart {
  target: TryTarget;
  scenario: number;
}

async function startScenario(start: ScenarioStart): Promise<void> {
  const { target, scenario } = start;
  const address = await findSidecarAddress(target);
  if (address === null) {
    const file = await scenarioFileOf(target);
    await files.writeJson(file, { scenario });
    return;
  }
  const headers = { "Content-Type": "application/json" };
  const body = JSON.stringify({ scenario });
  const request = { url: `${address}/scenario`, method: "POST", headers, body };
  const answer = await callSidecar(request);
  if (answer.status !== HTTP_STATUS.noContent)
    throw trySidecarError(`POST /scenario answered ${answer.status}`);
}

async function findScenario(target: TryTarget): Promise<number | null> {
  const address = await findSidecarAddress(target);
  if (address === null) return await findLocalScenario(target);
  const request = { url: `${address}/scenario`, method: "GET", headers: {}, body: null };
  const answer = await callSidecar(request);
  return readStartedScenario(answer.text);
}

async function taskOf(target: TryTarget): Promise<EventTask> {
  const manifest = await manifestOf(target);
  if (manifest.id === undefined) throw manifestError("tenbox.yaml has no id");
  return { project: manifest.id, task: target.id };
}

async function scenarioFileOf(target: TryTarget): Promise<string> {
  const { project, task } = await taskOf(target);
  return tryScenarioFile(tryDir(env().tenboxHome, project, task));
}

async function findLocalScenario(target: TryTarget): Promise<number | null> {
  const file = await scenarioFileOf(target);
  const text = await files.read(file);
  if (text === null) return null;
  return readStartedScenario(text);
}

interface CommandInput {
  target: TryTarget;
  command: string[];
  timeoutMs: number;
}

interface CommandRun {
  exitCode: number;
  output: string;
  startedAt: string;
  durationMs: number;
  scenario: number | null;
}

async function runCommand(input: CommandInput): Promise<CommandRun> {
  const { target, command, timeoutMs } = input;
  const scenario = await findScenario(target);
  const task = await taskOf(target);
  const cwd = await ensureDir(task);
  const startedAt = new Date().toISOString();
  const started = performance.now();
  const result = await processes.run(command, { cwd, timeoutMs });
  const durationMs = elapsedMs(started);
  const output = result.stdout + result.stderr;
  if (!result.timedOut)
    return { exitCode: result.exitCode, output, startedAt, durationMs, scenario };
  const limitLine = `tenbox try run: the command hit the time limit of ${timeoutMs} ms and was stopped\n`;
  const exitCode = result.exitCode || 1;
  return { exitCode, output: output + limitLine, startedAt, durationMs, scenario };
}

async function callSidecar(request: PlainRequest): Promise<PlainAnswer> {
  try {
    return await http.call(request);
  } catch (e) {
    throw trySidecarError(errorMessage(e));
  }
}

interface LogsQuery {
  target: TryTarget;
  since: string | undefined;
}

async function readLogs(query: LogsQuery): Promise<string[]> {
  const { target, since } = query;
  if (env().tryRuntime !== null) return [];
  const runtime = await hasRuntime(target);
  if (!runtime) return [];
  const project = await composeProjectOf(target);
  const text = await docker.composeLogs({ project, since });
  return text.split("\n").filter((line) => line.length > 0);
}

async function composeProjectOf(target: TryTarget): Promise<string> {
  const { project } = await projects.get(target.taskWorktree);
  return composeProjectName({ project: project.name, task: target.id });
}
