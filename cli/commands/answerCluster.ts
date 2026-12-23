import { noCardError } from "../../domain/errors/cards.ts";
import { cardAnswered } from "../../domain/events.ts";
import { sessionName } from "../../domain/sessions.ts";
import { events } from "../application/events.ts";
import { SESSION_START_STATE } from "../application/sessions.ts";
import type { AnswerInput } from "./answer.ts";
import type { ClusterTask } from "./nextCluster.ts";
import type { AnswerResult } from "./results.ts";

export interface ClusterAnswerInput extends AnswerInput {
  cluster: ClusterTask;
}

export async function answerClusterCard(input: ClusterAnswerInput): Promise<AnswerResult> {
  const { id, text, cluster } = input;
  const { task, manifest } = cluster;
  const open = cluster.folded.card;
  if (open === null) throw noCardError(id);
  await events.save(cardAnswered({ ...task, card: open.card, answer: text }));
  const session = sessionName(manifest.names, task.task);
  return {
    ok: true,
    task: id,
    card: open.card,
    agent: { session, state: SESSION_START_STATE.skipped },
  };
}
