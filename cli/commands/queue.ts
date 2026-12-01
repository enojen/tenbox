import { noTrackerToWriteError } from "../../domain/errors/tools.ts";
import type { TaskId } from "../../domain/ids.ts";
import { TRACKER_KIND } from "../../domain/trackers.ts";
import { projects } from "../application/projects.ts";
import { tasks } from "../application/tasks.ts";
import { env, log } from "../infra/env.ts";
import { makeTracker } from "../infra/tracker/index.ts";
import type { QueueResult } from "./results.ts";

export async function queueTask(id: TaskId): Promise<QueueResult> {
  const { manifest } = await projects.get(env().cwd);
  if (manifest.tracker.kind === TRACKER_KIND.none) throw noTrackerToWriteError();
  const tracker = makeTracker(manifest.tracker);
  const queuedName = manifest.tracker.statuses?.queued;
  const status = await tasks.updateStatus({ id, title: undefined }, tracker, queuedName);
  log(`${id} · ${status}`);
  return { ok: true, task: id, tracker: { kind: tracker.kind, status } };
}
