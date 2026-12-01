import { failedState } from "../../domain/errors/index.ts";
import type { TaskId } from "../../domain/ids.ts";
import { taskFile, taskMdFile, tenboxDir } from "../../domain/taskDirs.ts";
import {
  readTaskFile,
  renderTaskMd,
  type Task,
  type TaskFile,
  taskFileOf,
} from "../../domain/tasks.ts";
import { TRACKER_KIND, type Tracker } from "../../domain/trackers.ts";
import { files } from "../infra/files.ts";

interface TaskSource {
  id: TaskId;
  /** With a title, no tracker is needed. */
  title: string | undefined;
}

/** The real status name the tracker set, `skipped` or `failed: <reason>`. */
export type StatusUpdate = string;

const STATUS_SKIPPED = "skipped";

/** Tasks: one tracker item each, with its files in the task dir, reached as `.tenbox` in the task worktree. */
export const tasks = { get, find, ensureFiles, updateStatus, saveStatus };

/** From the title when one is given, else from the tracker. */
async function get(source: TaskSource, tracker: Tracker): Promise<Task> {
  const { id, title } = source;
  if (title)
    return { id, title, description: "", url: "", tracker: TRACKER_KIND.none, comments: [] };
  return await tracker.getTask(id);
}

/** The task in `task.json` of `dir`; null when it is missing, `bad-file` when it is not valid. */
async function find(dir: string): Promise<TaskFile | null> {
  const file = taskFile(dir);
  const text = await files.read(file);
  return text === null ? null : readTaskFile(text, file);
}

/** Makes the task files through `.tenbox` and returns the path of `task.md`; existing ones are kept. */
async function ensureFiles(taskWorktree: string, task: Task): Promise<string> {
  const dir = tenboxDir(taskWorktree);
  await files.mkdir(dir);
  const taskMd = taskMdFile(dir);
  const kept = await files.exists(taskMd);
  if (!kept) await files.write(taskMd, renderTaskMd(task));
  const taskJson = taskFile(dir);
  const jsonKept = await files.exists(taskJson);
  if (!jsonKept) await files.writeJson(taskJson, taskFileOf(task));
  return taskMd;
}

async function updateStatus(
  source: TaskSource,
  tracker: Tracker,
  name: string | undefined,
): Promise<StatusUpdate> {
  if (source.title || name === undefined) return STATUS_SKIPPED;
  try {
    return await tracker.updateTaskStatus(source.id, name);
  } catch (e) {
    return failedState(e);
  }
}

/** Writes the state into `task.json` of `dir`; a missing file is left alone. */
async function saveStatus(dir: string, status: string): Promise<void> {
  const task = await find(dir);
  if (task === null) return;
  await files.writeJson(taskFile(dir), { ...task, status });
}
