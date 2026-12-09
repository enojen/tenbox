import { cardUnansweredError } from "../../domain/errors/cards.ts";
import {
  cardAnswer,
  cardExpired,
  cardOpened,
  type EventTask,
  foldEvents,
} from "../../domain/events.ts";
import type { TaskId } from "../../domain/ids.ts";
import { durations } from "../../domain/utils.ts";
import { events } from "../application/events.ts";
import { elapsedMs, sleepMs } from "../infra/clock.ts";
import { env } from "../infra/env.ts";
import { getWorktreeTask } from "./record.ts";
import type { AskResult } from "./results.ts";

export interface AskInput {
  id: TaskId;
  question: string;
  options: string[];
  timeoutSeconds: number;
}

interface AnswerWait {
  task: EventTask;
  card: string;
  timeoutMs: number;
  started: number;
}

export async function askCard(input: AskInput): Promise<AskResult> {
  const { id, question, options, timeoutSeconds } = input;
  const { task } = await getWorktreeTask(id);
  const opened = await events.save(cardOpened({ ...task, question, options }));
  const timeoutMs = timeoutSeconds * durations.MS_PER_SECOND;
  const wait = { task, card: opened.id, timeoutMs, started: performance.now() };
  const answer = await waitForAnswer(wait);
  if (answer !== null) return { ok: true, task: id, card: opened.id, answer };
  const error = cardUnansweredError(opened.id, timeoutSeconds);
  await events.save(cardExpired({ ...task, card: opened.id, seconds: timeoutSeconds }));
  throw error;
}

async function waitForAnswer(wait: AnswerWait): Promise<string | null> {
  const { task, card, timeoutMs, started } = wait;
  const logged = await events.list(task);
  const answer = cardAnswer(foldEvents(logged), card);
  if (answer !== null) return answer;
  const remainingMs = timeoutMs - elapsedMs(started);
  if (remainingMs <= 0) return null;
  await sleepMs(Math.min(env().cardPollMs, remainingMs));
  return await waitForAnswer(wait);
}
