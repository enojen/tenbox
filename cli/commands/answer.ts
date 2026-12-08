import { noCardError } from "../../domain/errors/cards.ts";
import { cardAnswered, foldEvents, NEXT_STEP, nextStep, openCard } from "../../domain/events.ts";
import type { TaskId } from "../../domain/ids.ts";
import { taskDirLink } from "../../domain/taskDirs.ts";
import { events } from "../application/events.ts";
import {
  SESSION_START_STATE,
  type SessionEnsureInput,
  type SessionStartInfo,
  sessions,
} from "../application/sessions.ts";
import { answerClusterCard } from "./answerCluster.ts";
import { workerStart, worktreeHasFullChecks } from "./next.ts";
import { findClusterTask } from "./nextCluster.ts";
import { getWorktreeTask } from "./record.ts";
import type { AnswerResult } from "./results.ts";

export interface AnswerInput {
  id: TaskId;
  text: string;
}

export async function answerCard(input: AnswerInput): Promise<AnswerResult> {
  const { id, text } = input;
  const cluster = await findClusterTask(id);
  if (cluster !== null) return await answerClusterCard({ id, text, cluster });
  const worktreeTask = await getWorktreeTask(id);
  const { taskWorktree, task } = worktreeTask;
  const taskDir = taskDirLink(taskWorktree);
  const logged = await events.list({ taskDir, task });
  const open = openCard(foldEvents(logged));
  if (open === null) throw noCardError(id);
  const body = cardAnswered({ ...task, card: open.card, answer: text });
  const answered = await events.save({ taskDir, body });
  const state = foldEvents([...logged, answered]);
  const hasFullChecks = await worktreeHasFullChecks(taskWorktree);
  const step = nextStep({ state, hasFullChecks });
  const agent = await startWorkerUnlessAsking({
    target: { dir: taskWorktree },
    start: workerStart(worktreeTask),
    enabled: step !== NEXT_STEP.none,
  });
  return { ok: true, task: id, card: open.card, agent };
}

async function startWorkerUnlessAsking(input: SessionEnsureInput): Promise<SessionStartInfo> {
  if (!input.enabled) return { session: input.start.name, state: SESSION_START_STATE.skipped };
  const asking = await sessions.anyRunning({ targets: [input.target] });
  if (asking) return await sessions.ensure(input);
  return await sessions.start(input);
}
