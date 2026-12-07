import path from "node:path";
import {
  checkRunProjectName,
  composeBackingServices,
  composeOfYaml,
} from "../../domain/compose.ts";
import { isRuntimeError } from "../../domain/errors/docker.ts";
import { errorMessage } from "../../domain/errors/index.ts";
import type { TaskId } from "../../domain/ids.ts";
import { docker } from "../infra/docker.ts";
import { files } from "../infra/files.ts";
import { log } from "../infra/log.ts";
import { projects } from "./projects.ts";

export const backingServices = { start, stop };

const COMPOSE_FILE = "compose.yaml";

export interface BackingServicesTarget {
  id: TaskId;
  taskWorktree: string;
  clone: string;
}

async function start(target: BackingServicesTarget): Promise<void> {
  const services = await namesIn(target.clone);
  if (services.length === 0) return;
  await docker.composeUp({
    project: await projectName(target),
    file: path.join(target.clone, COMPOSE_FILE),
    services,
  });
}

async function stop(target: BackingServicesTarget): Promise<void> {
  try {
    await stopAll(target);
  } catch (e) {
    if (!isRuntimeError(e)) throw e;
    log(`tenbox: docker compose down failed: ${errorMessage(e)}`);
  }
}

async function stopAll(target: BackingServicesTarget): Promise<void> {
  const services = await namesIn(target.clone);
  if (services.length === 0) return;
  await docker.composeDown(await projectName(target));
}

async function namesIn(clone: string): Promise<string[]> {
  const text = await files.read(path.join(clone, COMPOSE_FILE));
  if (text === null) return [];
  return composeBackingServices(composeOfYaml(text));
}

async function projectName(target: BackingServicesTarget): Promise<string> {
  const { project } = await projects.get(target.taskWorktree);
  return checkRunProjectName({ project: project.name, task: target.id });
}
