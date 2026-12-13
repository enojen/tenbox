import path from "node:path";
import { checkRunProjectName, composeBackingServices } from "../../domain/compose.ts";
import { isRuntimeError } from "../../domain/errors/docker.ts";
import { errorMessage } from "../../domain/errors/index.ts";
import type { TaskId } from "../../domain/ids.ts";
import { docker } from "../infra/docker.ts";
import { files } from "../infra/files.ts";
import { log } from "../infra/log.ts";
import { composes } from "./composes.ts";
import { manifests } from "./manifests.ts";
import { projects } from "./projects.ts";

export const backingServices = { start, stop };

const COMPOSE_FILE = "compose.yaml";

interface BackingServicesTarget {
  id: TaskId;
  taskWorktree: string;
  clone: string;
}

async function start(target: BackingServicesTarget): Promise<void> {
  const services = await namesIn(target);
  if (services.length === 0) return;
  const project = await projectName(target);
  await docker.composeUp({
    project,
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
  const services = await namesIn(target);
  if (services.length === 0) return;
  const project = await projectName(target);
  await docker.composeDown(project);
}

async function namesIn(target: BackingServicesTarget): Promise<string[]> {
  const text = await files.read(path.join(target.clone, COMPOSE_FILE));
  if (text === null) return [];
  const manifest = await manifests.get(target.clone);
  return composeBackingServices(composes.ofYaml(text), manifest.try?.service ?? null);
}

async function projectName(target: BackingServicesTarget): Promise<string> {
  const { project } = await projects.get(target.taskWorktree);
  return checkRunProjectName({ project: project.name, task: target.id });
}
