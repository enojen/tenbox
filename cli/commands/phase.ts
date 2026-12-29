import { organizationOf, PHASE_STATE } from "../../domain/lanes.ts";
import { lanes } from "../application/lanes.ts";
import type { LaneInput } from "./lane.ts";
import type { PhaseMoveResult, PhasePlanResult } from "./results.ts";

export interface PhasePlanInput extends LaneInput {
  name: string;
  doneWhen: string;
}

export async function planPhase(input: PhasePlanInput): Promise<PhasePlanResult> {
  const { lane, name, doneWhen } = input;
  const planned = await lanes.planPhase({
    ...organizationOf(input),
    lane,
    name,
    done_when: doneWhen,
  });
  return { ok: true, lane, phase: planned.phase, name, done_when: doneWhen };
}

export interface PhaseInput extends LaneInput {
  phase: number;
}

export async function startPhase(input: PhaseInput): Promise<PhaseMoveResult> {
  const { lane, phase } = input;
  await lanes.startPhase({ ...organizationOf(input), lane, phase });
  return { ok: true, lane, phase, state: PHASE_STATE.started };
}

export interface PhaseFinishInput extends PhaseInput {
  evidence: string;
}

export async function finishPhase(input: PhaseFinishInput): Promise<PhaseMoveResult> {
  const { lane, phase, evidence } = input;
  await lanes.finishPhase({ ...organizationOf(input), lane, phase, evidence });
  return { ok: true, lane, phase, state: PHASE_STATE.finished };
}

export interface PhaseSkipInput extends PhaseInput {
  reason: string;
}

export async function skipPhase(input: PhaseSkipInput): Promise<PhaseMoveResult> {
  const { lane, phase, reason } = input;
  await lanes.skipPhase({ ...organizationOf(input), lane, phase, reason });
  return { ok: true, lane, phase, state: PHASE_STATE.skipped };
}
