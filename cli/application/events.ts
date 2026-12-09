import type {
  EventTask,
  LoggedEvent,
  TenportEvent,
  TenportEventBody,
} from "../../domain/events.ts";
import { newEventId } from "../../domain/ids.ts";
import { tenport } from "../infra/tenport.ts";

export const events = { save, list };

async function save(body: TenportEventBody): Promise<TenportEvent> {
  const event: TenportEvent = { id: newEventId(), at: new Date().toISOString(), ...body };
  await tenport.sendEvents([event]);
  return event;
}

function list(task: EventTask): Promise<LoggedEvent[]> {
  return tenport.listTaskEvents({ task, after: null });
}
