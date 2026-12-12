import type {
  EventTask,
  LoggedEvent,
  TenportEvent,
  TenportEventBody,
} from "../../domain/events.ts";
import { newEventId } from "../../domain/ids.ts";
import { tenport } from "../infra/tenport.ts";
import { worktrees } from "./worktrees/index.ts";

export const events = { save, list };

async function save(body: TenportEventBody): Promise<TenportEvent> {
  const worktreeHead = await worktrees.findHead(body);
  const stamp = { id: newEventId(), at: new Date().toISOString() };
  const event: TenportEvent = { ...stamp, ...body, ...worktreeHead };
  await tenport.sendEvents([event]);
  return event;
}

function list(task: EventTask): Promise<LoggedEvent[]> {
  return tenport.listTaskEvents({ task, after: null });
}
