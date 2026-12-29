import type { LaneId } from "../../domain/ids.ts";
import { organizationOf } from "../../domain/lanes.ts";
import { LANE_PROMPT_COMMAND, laneSessionContext, laneSessionName } from "../../domain/sessions.ts";
import { lanes } from "../application/lanes.ts";
import { sessions } from "../application/sessions.ts";
import type { ClaudeStart } from "../infra/claude/background.ts";
import { env } from "../infra/env.ts";
import type {
  LaneCloseResult,
  LaneDecisionResult,
  LaneListResult,
  LaneOpenResult,
  LaneShowResult,
  LaneStartResult,
  PlainTextOutput,
} from "./results.ts";

export interface LaneInput {
  lane: LaneId;
  organization?: string;
}

export interface LaneOpenInput extends LaneInput {
  goal: string;
}

export async function openLane(input: LaneOpenInput): Promise<LaneOpenResult> {
  const { lane, goal } = input;
  const { organization, dir } = await lanes.open(input);
  return { ok: true, organization, lane, goal, lane_dir: dir };
}

export interface LaneCloseInput extends LaneInput {
  reason: string;
}

export async function closeLane(input: LaneCloseInput): Promise<LaneCloseResult> {
  await lanes.close(input);
  return { ok: true, ...input };
}

export interface LaneDecisionInput extends LaneInput {
  text: string;
  phase: number | undefined;
}

export async function decideLane(input: LaneDecisionInput): Promise<LaneDecisionResult> {
  const { phase, ...rest } = input;
  const made = phase === undefined ? rest : { ...rest, phase };
  await lanes.writeDecision(made);
  return { ok: true, ...made };
}

export interface LaneListInput {
  organization?: string;
  all: boolean;
}

export async function listLanes(input: LaneListInput): Promise<LaneListResult> {
  const found = await lanes.list(input);
  return { ok: true, ...organizationOf(input), lanes: found };
}

export async function showLaneText(input: LaneInput): Promise<PlainTextOutput> {
  const folded = await lanes.get(input);
  return { text: laneSessionContext(folded) };
}

export async function showLane(input: LaneInput): Promise<LaneShowResult> {
  const { id, ...folded } = await lanes.get(input);
  return { ok: true, ...folded, lane: id };
}

export async function startLane(input: LaneInput): Promise<LaneStartResult> {
  const { lane } = input;
  const { organization, dir, clones } = await lanes.ensureClones(input);
  const agent = await sessions.ensure({
    target: { dir },
    start: laneStart(lane),
    enabled: true,
  });
  return { ok: true, organization, lane, lane_dir: dir, clones, agent };
}

function laneStart(lane: LaneId): ClaudeStart {
  return {
    pluginDir: env().tenboxRoot,
    name: laneSessionName(lane),
    prompt: `${LANE_PROMPT_COMMAND} ${lane}`,
  };
}
