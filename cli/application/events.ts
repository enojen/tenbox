import path from "node:path";
import { errorMessage } from "../../domain/errors/index.ts";
import {
  type EventTask,
  eventLogDir,
  eventLogFile,
  isEventFile,
  joinEvents,
  type LoggedEvent,
  outboxDir,
  outboxEventFile,
  readLoggedEvent,
  readOutboxEvent,
  type TenportEvent,
  type TenportEventBody,
} from "../../domain/events.ts";
import { newEventId } from "../../domain/ids.ts";
import { projectHome } from "../../domain/projects.ts";
import { env } from "../infra/env.ts";
import { files } from "../infra/files.ts";
import { failedStatus, HTTP_STATUS, httpFailureMessage, isEventRefused } from "../infra/http.ts";
import { log } from "../infra/log.ts";
import { tenport } from "../infra/tenport.ts";

export const events = { save, list };

interface NewEvent {
  taskDir: string | null;
  body: TenportEventBody;
}

async function save(newEvent: NewEvent): Promise<TenportEvent> {
  const { taskDir, body } = newEvent;
  const event: TenportEvent = { id: newEventId(), at: new Date().toISOString(), ...body };
  if (taskDir !== null) await files.writeJson(eventLogFile(eventLogDir(taskDir), event.id), event);
  await send(event);
  return event;
}

interface TaskEvents {
  taskDir: string;
  task: EventTask | null;
}

async function list(taskEvents: TaskEvents): Promise<LoggedEvent[]> {
  const logged = await readEventLog(taskEvents.taskDir);
  const stored = await listStored(taskEvents.task);
  return joinEvents(logged, stored);
}

async function readEventLog(taskDir: string): Promise<LoggedEvent[]> {
  const eventLog = eventLogDir(taskDir);
  const names = await files.list(eventLog);
  const texts = await Promise.all(
    names.filter(isEventFile).map((name) => files.read(path.join(eventLog, name))),
  );
  return texts.map((text) => readLoggedEvent(text ?? "")).filter((event) => event !== undefined);
}

async function listStored(task: EventTask | null): Promise<LoggedEvent[]> {
  if (task === null || env().tenport === null) return [];
  try {
    return await tenport.listTaskEvents({ task, after: null });
  } catch (e) {
    log(
      `events of Tenport not read, the event log alone is used: ${httpFailureMessage(e) ?? errorMessage(e)}`,
    );
    return [];
  }
}

async function send(event: TenportEvent): Promise<void> {
  const config = env();
  if (config.tenport === null) return;
  const outbox = outboxDir(projectHome(config.tenboxHome, event.project));
  try {
    await files.write(outboxEventFile(outbox, event.id), `${JSON.stringify(event)}\n`);
    await sendAll(outbox);
  } catch (e) {
    log(`task event not sent: ${errorMessage(e)}`);
  }
}

async function sendAll(outbox: string): Promise<void> {
  const waiting = await listOutbox(outbox);
  for (const file of waiting) {
    const sent = await sendOne(file);
    if (!sent) return;
  }
}

async function listOutbox(outbox: string): Promise<string[]> {
  const names = await files.list(outbox);
  return names
    .filter(isEventFile)
    .sort()
    .map((name) => path.join(outbox, name));
}

async function sendOne(file: string): Promise<boolean> {
  const text = await files.read(file);
  if (text === null) return true;
  const event = readOutboxEvent(text);
  if (event === undefined) return drop(file, "not JSON");
  try {
    await tenport.sendEvents([event]);
  } catch (e) {
    const reason = httpFailureMessage(e) ?? errorMessage(e);
    if (isNeverTaken(e)) return drop(file, reason);
    log(`task event kept in the outbox: ${reason}`);
    return false;
  }
  await files.remove(file);
  return true;
}

function isNeverTaken(error: unknown): boolean {
  return failedStatus(error) === HTTP_STATUS.badRequest || isEventRefused(error);
}

async function drop(file: string, reason: string): Promise<boolean> {
  log(`task event dropped: ${path.basename(file)}: ${reason}`);
  await files.remove(file);
  return true;
}
