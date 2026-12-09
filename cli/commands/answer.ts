import { noCardError } from "../../domain/errors/cards.ts";
import { cardAnswered, foldEvents, openCard } from "../../domain/events.ts";
import type { TaskId } from "../../domain/ids.ts";
import { events } from "../application/events.ts";
import { answerClusterCard } from "./answerCluster.ts";
import { startNextStep } from "./next.ts";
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
  const { task } = await getWorktreeTask(id);
  const logged = await events.list(task);
  const open = openCard(foldEvents(logged));
  if (open === null) throw noCardError(id);
  await events.save(cardAnswered({ ...task, card: open.card, answer: text }));
  const next = await startNextStep(id);
  return { ok: true, task: id, card: open.card, agent: next.agent };
}
