import { notInLaneDirError } from "../../domain/errors/lanes.ts";
import { type Handoff, laneOfDir } from "../../domain/lanes.ts";
import { lanes } from "../application/lanes.ts";
import { env } from "../infra/env.ts";
import type { HandoffResult } from "./results.ts";

export async function writeHandoff(handoff: Handoff): Promise<HandoffResult> {
  const { summary, next, traps, open_questions } = handoff;
  const { tenboxHome, cwd } = env();
  const found = laneOfDir(tenboxHome, cwd);
  if (found === null) throw notInLaneDirError(cwd);
  const { organization, lane } = found;
  await lanes.writeHandoff({ organization, lane, summary, next, traps, open_questions });
  return { ok: true, lane, handoff: { summary, next, traps, open_questions } };
}
