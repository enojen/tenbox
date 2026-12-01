import { z } from "zod";
import { trackerAuthError, trackerError } from "../../../domain/errors/tools.ts";
import { type TaskId, taskId } from "../../../domain/ids.ts";
import type { TrackerConfig } from "../../../domain/manifests.ts";
import { type NewTask, oldestFirst, type Task, type TaskComment } from "../../../domain/tasks.ts";
import { TRACKER_KIND, type Tracker } from "../../../domain/trackers.ts";
import { type Endpoint, http } from "../http.ts";

const API = "https://api.clickup.com/api/v2";

const TaskSchema = z.object({
  id: z.string(),
  name: z.string(),
  markdown_description: z.string().nullable(),
  url: z.string(),
  status: z.object({ status: z.string() }),
  list: z.object({ id: z.string() }),
});

const CommentListSchema = z.object({
  comments: z.array(
    z.object({
      comment_text: z.string(),
      user: z.object({ username: z.string() }),
      date: z.string(),
    }),
  ),
});

const ClickupStatusSchema = z.object({
  status: z.string(),
  type: z.string(),
  orderindex: z.number(),
});

const ListSchema = z.object({ statuses: z.array(ClickupStatusSchema) });

const CreatedTaskSchema = z.object({ id: z.string(), url: z.string() });

export type ClickupStatus = z.infer<typeof ClickupStatusSchema>;
type ClickupTask = z.infer<typeof TaskSchema>;

interface Connection {
  headers: Record<string, string>;
  /** `tracker.list`: the list a new task goes to; undefined until a project sets it. */
  list: string | undefined;
  /** `tracker.parent`: a new task is a subtask of this task, in the parent's list. */
  parent: string | undefined;
}

interface StatusChoice {
  statuses: ClickupStatus[];
  name: string;
  listId: string;
}

/**
 * ClickUp over REST API v2. The key comes from `tracker.api_key` or `CLICKUP_API_KEY`. With
 * `tracker.parent`, new tasks are its subtasks.
 */
export function clickupTracker(config: TrackerConfig): Tracker {
  const apiKey = config.api_key || process.env.CLICKUP_API_KEY;
  if (!apiKey) {
    const message = "ClickUp: set tracker.api_key in tenbox.local.yaml or CLICKUP_API_KEY";
    throw trackerAuthError(message);
  }
  const connection = {
    headers: { Authorization: apiKey },
    list: config.list,
    parent: config.parent,
  };
  return {
    kind: TRACKER_KIND.clickup,
    getTask: (id) => getTask(connection, id),
    updateTaskStatus: (id, name) => updateTaskStatus(connection, id, name),
    createTask: (task) => createTask(connection, task),
  };
}

/**
 * The tasks path of the list of a new task: the parent's list, as ClickUp wants for a subtask,
 * else `tracker.list`; without either, nothing can be written.
 */
async function listPath(connection: Connection): Promise<string> {
  const list = await findListId(connection);
  if (!list) {
    throw trackerError("ClickUp: set tracker.list to the id of the list, for example 901234567");
  }
  return `/list/${encodeURIComponent(list)}/task`;
}

async function findListId(connection: Connection): Promise<string | undefined> {
  if (!connection.parent) return connection.list;
  const parent = await fetchTask(connection, connection.parent);
  return parent.list.id;
}

/** ClickUp makes a tag on first use, so the labels need no step of their own. */
async function createTask(connection: Connection, task: NewTask): Promise<Task> {
  const tasksPath = await listPath(connection);
  const parent = connection.parent && { parent: connection.parent };
  const created = await http.post({
    endpoint: endpoint(connection, tasksPath),
    body: { name: task.title, markdown_description: task.body, tags: task.labels, ...parent },
    schema: CreatedTaskSchema,
  });
  return {
    id: taskId(created.id),
    title: task.title,
    description: task.body,
    url: created.url,
    tracker: TRACKER_KIND.clickup,
    comments: [],
  };
}

function endpoint(connection: Connection, path: string): Endpoint {
  return {
    service: "ClickUp",
    url: `${API}${path}`,
    headers: connection.headers,
    errorCode: "tracker",
  };
}

async function getTask(connection: Connection, id: TaskId): Promise<Task> {
  const task = await fetchTask(connection, id);
  const comments = await getComments(connection, id);
  return {
    id,
    title: task.name,
    description: task.markdown_description ?? "",
    url: task.url,
    tracker: TRACKER_KIND.clickup,
    comments,
  };
}

function fetchTask(connection: Connection, id: string): Promise<ClickupTask> {
  const path = `/task/${encodeURIComponent(id)}?include_markdown_description=true`;
  return http.get({ endpoint: endpoint(connection, path), schema: TaskSchema });
}

async function updateTaskStatus(connection: Connection, id: TaskId, name: string): Promise<string> {
  const task = await fetchTask(connection, id);
  const listId = task.list.id;
  const list = await http.get({
    endpoint: endpoint(connection, `/list/${encodeURIComponent(listId)}`),
    schema: ListSchema,
  });
  const status = pickStatus({ statuses: list.statuses, name, listId });
  await http.put({
    endpoint: endpoint(connection, `/task/${encodeURIComponent(task.id)}`),
    body: { status },
    schema: z.unknown(),
  });
  return status;
}

async function getComments(connection: Connection, id: string): Promise<TaskComment[]> {
  const path = `/task/${encodeURIComponent(id)}/comment`;
  const list = await http.get({ endpoint: endpoint(connection, path), schema: CommentListSchema });
  return oldestFirst(
    list.comments.map((c) => ({
      author: c.user.username,
      date: new Date(Number(c.date)).toISOString(),
      body: c.comment_text,
    })),
  );
}

export function pickStatus(choice: StatusChoice): string {
  const wanted = choice.name.toLowerCase();
  const found = choice.statuses.find((s) => s.status.toLowerCase() === wanted);
  if (found) return found.status;
  const sorted = [...choice.statuses].sort((a, b) => a.orderindex - b.orderindex);
  const has = sorted.map((s) => s.status).join(", ");
  throw trackerError(
    `ClickUp: no status "${choice.name}" in list ${choice.listId}; it has: ${has}`,
  );
}
