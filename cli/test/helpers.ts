import { spyOn } from "bun:test";
import { stat } from "node:fs/promises";
import path from "node:path";
import {
  eventLogDir,
  eventLogFile,
  type LoggedEvent,
  readLoggedEvent,
} from "../../domain/events.ts";
import { files } from "../infra/files.ts";
import { hasErrorCode } from "../infra/nodeErrors.ts";

export interface Captured<T> {
  value: T;
  stderr: string;
}

export async function captureStderr<T>(read: () => Promise<T>): Promise<Captured<T>> {
  let stderr = "";
  const spy = spyOn(process.stderr, "write").mockImplementation((chunk: string | Uint8Array) => {
    stderr += String(chunk);
    return true;
  });
  try {
    const value = await read();
    return { value, stderr };
  } finally {
    spy.mockRestore();
  }
}

export async function exists(p: string): Promise<boolean> {
  try {
    await stat(p);
    return true;
  } catch (e) {
    if (hasErrorCode(e, ["ENOENT", "ENOTDIR"])) return false;
    throw e;
  }
}

export async function readEventLog(taskDir: string): Promise<(LoggedEvent | undefined)[]> {
  const eventLog = eventLogDir(taskDir);
  const names = await files.list(eventLog);
  const texts = await Promise.all(
    names.sort().map((name) => files.read(path.join(eventLog, name))),
  );
  return texts.map((text) => readLoggedEvent(text ?? ""));
}

export async function writeTaskEvent(
  taskWorktree: string,
  event: Record<string, unknown> & { id: string },
): Promise<void> {
  const eventLog = eventLogDir(path.join(taskWorktree, ".tenbox"));
  const at = new Date().toISOString();
  const task = { at, project: "k7f3qa", task: "T-1" };
  await files.writeJson(eventLogFile(eventLog, event.id), { ...task, ...event });
}

const WAIT_STEP_MS = 50;
const WAIT_LIMIT_MS = 20_000;

export async function waitFor<T>(read: () => Promise<T | undefined>): Promise<T> {
  const deadline = Date.now() + WAIT_LIMIT_MS;
  while (Date.now() < deadline) {
    const value = await read();
    if (value !== undefined) return value;
    await Bun.sleep(WAIT_STEP_MS);
  }
  throw new Error("waitFor: the condition did not come true");
}
