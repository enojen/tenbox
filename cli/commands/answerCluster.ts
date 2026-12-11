import { noCardError } from "../../domain/errors/cards.ts";
import { cardAnswered, foldEvents, openCard } from "../../domain/events.ts";
import { sessionName } from "../../domain/sessions.ts";
import { events } from "../application/events.ts";
import { SESSION_START_STATE } from "../application/sessions.ts";
import { failedStatus, HTTP_STATUS } from "../infra/http.ts";
import type { AnswerInput } from "./answer.ts";
import {
  type ClusterTask,
  clusterStepOf,
  clusterStepOfTask,
  startClusterStep,
} from "./nextCluster.ts";
import type { AnswerResult, NextResult } from "./results.ts";

export interface ClusterAnswerInput extends AnswerInput {
  cluster: ClusterTask;
}

export async function answerClusterCard(input: ClusterAnswerInput): Promise<AnswerResult> {
  const { id, text, cluster } = input;
  const { task } = cluster;
  const open = openCard(cluster.state);
  if (open === null) throw noCardError(id);
  const body = cardAnswered({ ...task, card: open.card, answer: text });
  await events.save(body);
  const logged = await events.list(task);
  const state = foldEvents(logged);
  const answered = { ...cluster, state };
  const next = await startStepUnlessBusy(answered);
  return { ok: true, task: id, card: open.card, agent: next.agent, ...runOf(next.run) };
}

async function startStepUnlessBusy(
  cluster: ClusterTask,
): Promise<Pick<NextResult, "agent" | "run">> {
  try {
    return await startClusterStep(clusterStepOfTask(cluster), clusterStepOf(cluster));
  } catch (e) {
    if (failedStatus(e) !== HTTP_STATUS.conflict) throw e;
    const session = sessionName(cluster.manifest.names, cluster.task.task);
    return { agent: { session, state: SESSION_START_STATE.exists } };
  }
}

function runOf(run: string | undefined): { run?: string } {
  return run === undefined ? {} : { run };
}
