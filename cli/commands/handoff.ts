import { notInLaneDirError } from "../../domain/errors/lanes.ts";
import { type Handoff, laneOfDir } from "../../domain/lanes.ts";
import { lanes } from "../application/lanes.ts";
import { organizations } from "../application/organizations.ts";
import { env } from "../infra/env.ts";
import type { HandoffResult } from "./results.ts";

export interface HandoffInput extends Handoff {
  organization: string | null;
}

export async function writeHandoff(input: HandoffInput): Promise<HandoffResult> {
  const { summary, next, traps, open_questions } = input;
  const { tenboxHome, cwd } = env();
  const lane = laneOfDir(tenboxHome, cwd);
  if (lane === null) throw notInLaneDirError(cwd);
  const organization = await organizations.get(input.organization);
  await lanes.writeHandoff({ organization, lane, summary, next, traps, open_questions });
  return { ok: true, lane, handoff: { summary, next, traps, open_questions } };
}
