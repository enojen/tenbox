import type { LaneId } from "../../domain/ids.ts";
import { lanes } from "../application/lanes.ts";
import { organizations } from "../application/organizations.ts";
import type { LaneOpenResult, LaneShowResult } from "./results.ts";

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

export async function showLane(input: LaneInput): Promise<LaneShowResult> {
  const organization = await organizations.get(input.organization);
  const { id, ...folded } = await lanes.get({ organization, lane: input.lane });
  return { ok: true, ...folded, lane: id };
}
