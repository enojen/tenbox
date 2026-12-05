import { type Proof, proofRecorded } from "../../domain/events.ts";
import type { TaskId } from "../../domain/ids.ts";
import { saveRecord } from "./record.ts";
import type { RecordResult } from "./results.ts";

export interface ProofInput extends Proof {
  id: TaskId;
}

export function recordProof(input: ProofInput): Promise<RecordResult> {
  const { id, behaviour, file, test, failure } = input;
  return saveRecord(id, (task) => proofRecorded({ ...task, behaviour, file, test, failure }));
}
