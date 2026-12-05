import { tryWritten } from "../../domain/events.ts";
import type { TaskId } from "../../domain/ids.ts";
import { saveRecord } from "./record.ts";
import type { RecordResult } from "./results.ts";

export interface NoTryInput {
  id: TaskId;
  reason: string;
}

export function writeNoTry(input: NoTryInput): Promise<RecordResult> {
  return saveRecord(input.id, (task) => tryWritten({ ...task, none: true, reason: input.reason }));
}
