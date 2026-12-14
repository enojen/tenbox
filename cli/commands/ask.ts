import { cardUnansweredError } from "../../domain/errors/cards.ts";
import {
  cardAnswer,
  cardExpired,
  cardOpened,
  type EventTask,
  loggedEventOf,
  type StoredEvent,
} from "../../domain/events.ts";
import type { TaskId } from "../../domain/ids.ts";
import { durations } from "../../domain/utils.ts";
import { events } from "../application/events.ts";
import { tenport } from "../infra/tenport.ts";
import { getWorktreeTask } from "./record.ts";
import type { AskResult } from "./results.ts";

const RECONNECT_PAUSE_MS = 500;

export interface AskInput {
  id: TaskId;
  question: string;
  options: string[];
  timeoutSeconds: number;
}

interface AnswerWait {
  task: EventTask;
  card: string;
  after: number | null;
  signal: AbortSignal;
}

export async function askCard(input: AskInput): Promise<AskResult> {
  const { id, question, options, timeoutSeconds } = input;
  const { task } = await getWorktreeTask(id);
  const opened = await events.save(cardOpened({ ...task, question, options }));
  const signal = AbortSignal.timeout(timeoutSeconds * durations.MS_PER_SECOND);
  const answer = await waitForAnswer({ task, card: opened.id, after: null, signal });
  if (answer !== null) return { ok: true, task: id, card: opened.id, answer };
  const error = cardUnansweredError(opened.id, timeoutSeconds);
  await events.save(cardExpired({ ...task, card: opened.id, seconds: timeoutSeconds }));
  throw error;
}

async function waitForAnswer(wait: AnswerWait): Promise<string | null> {
  const read = { after: wait.after };
  for await (const stored of tenport.followTaskEvents({ ...wait, after: read.after })) {
    read.after = stored.position;
    const answer = answerIn(stored, wait.card);
    if (answer !== null) return answer;
  }
  if (wait.signal.aborted) return null;
  if (read.after === wait.after) await Bun.sleep(RECONNECT_PAUSE_MS);
  return await waitForAnswer({ ...wait, after: read.after });
}

function answerIn(stored: StoredEvent, card: string): string | null {
  const event = loggedEventOf(stored);
  return event === undefined ? null : cardAnswer(event, card);
}
