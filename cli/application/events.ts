import path from "node:path";
import { errorMessage } from "../../domain/errors/index.ts";
import {
  isOutboxEventFile,
  outboxDir,
  outboxEventFile,
  readOutboxEvent,
  type TenportEvent,
  type TenportEventBody,
} from "../../domain/events.ts";
import { newEventId } from "../../domain/ids.ts";
import { projectDir } from "../../domain/projects.ts";
import { env, log, type TenportServer } from "../infra/env.ts";
import { files } from "../infra/files.ts";
import { failedStatus, HTTP_STATUS, httpFailureMessage } from "../infra/http.ts";
import { tenport } from "../infra/tenport.ts";

export const events = { send };

async function send(body: TenportEventBody): Promise<void> {
  const { tenport: server, tenboxHome } = env();
  if (server === null) return;
  const event: TenportEvent = { id: newEventId(), at: new Date().toISOString(), ...body };
  const outbox = outboxDir(projectDir(tenboxHome, body.project));
  try {
    await files.write(outboxEventFile(outbox, event.id), `${JSON.stringify(event)}\n`);
    await sendAll(server, outbox);
  } catch (e) {
    log(`task event not sent: ${errorMessage(e)}`);
  }
}

async function sendAll(server: TenportServer, outbox: string): Promise<void> {
  const waiting = await listOutbox(outbox);
  for (const file of waiting) {
    const sent = await sendOne(server, file);
    if (!sent) return;
  }
}

async function listOutbox(outbox: string): Promise<string[]> {
  const names = await files.list(outbox);
  return names
    .filter(isOutboxEventFile)
    .sort()
    .map((name) => path.join(outbox, name));
}

async function sendOne(server: TenportServer, file: string): Promise<boolean> {
  const text = await files.read(file);
  if (text === null) return true;
  const event = readOutboxEvent(text);
  if (event === undefined) return drop(file, "not JSON");
  try {
    await tenport.sendEvents({ server, events: [event] });
  } catch (e) {
    const reason = httpFailureMessage(e) ?? errorMessage(e);
    if (failedStatus(e) === HTTP_STATUS.badRequest) return drop(file, reason);
    log(`task event kept in the outbox: ${reason}`);
    return false;
  }
  await files.remove(file);
  return true;
}

async function drop(file: string, reason: string): Promise<boolean> {
  log(`task event dropped: ${path.basename(file)}: ${reason}`);
  await files.remove(file);
  return true;
}
