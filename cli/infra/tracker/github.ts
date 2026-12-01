import { trackerError } from "../../../domain/errors/tools.ts";
import { type TaskId, taskId } from "../../../domain/ids.ts";
import {
  labelsIntoBody,
  type NewTask,
  oldestFirst,
  type Task,
  type TaskComment,
} from "../../../domain/tasks.ts";
import { TRACKER_KIND, type Tracker } from "../../../domain/trackers.ts";
import { gh, ISSUE_STATE, type IssueState, type IssueTarget } from "../gh.ts";

/**
 * GitHub Issues of the repository of the current directory, through `gh`. The task id is the
 * issue number. In progress leaves the issue open; done closes it.
 */
export const githubTracker: Tracker = githubIssues(null);

/** The issues of `repo` (`owner/name`), or of the repository of the current directory. */
export function githubIssues(repo: string | null): Tracker {
  const target = (): IssueTarget => ({ dir: process.cwd(), repo });
  return {
    kind: TRACKER_KIND.github,
    getTask: (id) => fetchTask(target(), id),
    updateTaskStatus: (id, name) => updateIssueStatus(target(), id, name),
    createTask: (task) => createIssue(target(), task),
  };
}

async function fetchTask(target: IssueTarget, id: TaskId): Promise<Task> {
  const issue = await gh.viewIssue(target, id);
  const comments = await fetchComments(target, id);
  return {
    id,
    title: issue.title,
    description: issue.body,
    url: issue.url,
    tracker: TRACKER_KIND.github,
    comments,
  };
}

async function updateIssueStatus(target: IssueTarget, id: TaskId, name: string): Promise<string> {
  const state = issueStateOf(name);
  const issue = await gh.viewIssue(target, id);
  if (issue.state === state) return state;
  if (state === ISSUE_STATE.closed) await gh.closeIssue(target, id);
  else await gh.reopenIssue(target, id);
  return state;
}

function issueStateOf(name: string): IssueState {
  const state = Object.values(ISSUE_STATE).find((s) => s === name.toUpperCase());
  if (state !== undefined) return state;
  throw trackerError(`GitHub Issues: no status "${name}"; an issue is open or closed`);
}

async function fetchComments(target: IssueTarget, id: string): Promise<TaskComment[]> {
  const comments = await gh.issueComments(target, id);
  return oldestFirst(
    comments.map((c) => ({ author: c.author.login, date: c.createdAt, body: c.body })),
  );
}

/**
 * A label the repository lacks is created first: `gh issue create` refuses an unknown one. A
 * login without push access may set none, so its labels go into the body for a person to set.
 */
async function createIssue(target: IssueTarget, task: NewTask): Promise<Task> {
  const allowed = await gh.canLabel(target);
  if (allowed) await ensureLabels(target, task.labels);
  const written = allowed ? task : labelsIntoBody(task);
  const issue = await gh.createIssue(target, written);
  return {
    id: taskId(String(issue.number)),
    title: written.title,
    description: written.body,
    url: issue.url,
    tracker: TRACKER_KIND.github,
    comments: [],
  };
}

async function ensureLabels(target: IssueTarget, labels: string[]): Promise<void> {
  const known = await gh.listLabels(target);
  for (const label of labels) {
    if (!known.includes(label)) await gh.createLabel(target, label);
  }
}
