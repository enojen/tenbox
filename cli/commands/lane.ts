import type { LaneId } from "../../domain/ids.ts";
import { LANE_PROMPT_COMMAND, laneSessionContext, laneSessionName } from "../../domain/sessions.ts";
import { lanes } from "../application/lanes.ts";
import { organizations } from "../application/organizations.ts";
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
  organization: string | null;
}

export interface LaneOpenInput extends LaneInput {
  goal: string;
}

export async function openLane(input: LaneOpenInput): Promise<LaneOpenResult> {
  const { lane, goal } = input;
  const organization = await organizations.get(input.organization);
  const dir = await lanes.open({ organization, lane, goal });
  return { ok: true, organization, lane, goal, lane_dir: dir };
}

export interface LaneCloseInput extends LaneInput {
  reason: string;
}

export async function closeLane(input: LaneCloseInput): Promise<LaneCloseResult> {
  const { lane, reason } = input;
  const organization = await organizations.get(input.organization);
  await lanes.close({ organization, lane, reason });
  return { ok: true, organization, lane, reason };
}

export interface LaneDecisionInput extends LaneInput {
  text: string;
  phase: number | undefined;
}

export async function decideLane(input: LaneDecisionInput): Promise<LaneDecisionResult> {
  const { lane, text, phase } = input;
  const organization = await organizations.get(input.organization);
  const made = phase === undefined ? { text } : { text, phase };
  await lanes.writeDecision({ organization, lane, ...made });
  return { ok: true, organization, lane, ...made };
}

export interface LaneListInput {
  organization: string | null;
  all: boolean;
}

export async function listLanes(input: LaneListInput): Promise<LaneListResult> {
  const organization = await organizations.get(input.organization);
  const found = await lanes.list({ organization, all: input.all });
  return { ok: true, organization, lanes: found };
}

export async function showLaneText(input: LaneInput): Promise<PlainTextOutput> {
  const organization = await organizations.get(input.organization);
  const folded = await lanes.get({ organization, lane: input.lane });
  return { text: laneSessionContext(folded) };
}

export async function showLane(input: LaneInput): Promise<LaneShowResult> {
  const organization = await organizations.get(input.organization);
  const { id, ...folded } = await lanes.get({ organization, lane: input.lane });
  return { ok: true, ...folded, lane: id };
}

export async function startLane(input: LaneInput): Promise<LaneStartResult> {
  const { lane } = input;
  const organization = await organizations.get(input.organization);
  const { dir, clones } = await lanes.ensureClones({ organization, lane });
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
