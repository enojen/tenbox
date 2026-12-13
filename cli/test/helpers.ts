import { spyOn } from "bun:test";
import { stat } from "node:fs/promises";
import { jsons } from "../../domain/utils.ts";
import { files } from "../infra/files.ts";
import { hasErrorCode } from "../infra/nodeErrors.ts";
import type { FakeTenport } from "./tenport.ts";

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

export function writeTaskEvent(
  tenport: FakeTenport,
  event: Record<string, unknown> & { id: string },
): void {
  const at = new Date().toISOString();
  tenport.storedEvents.push({ at, project: "k7f3qa", task: "T-1", ...event });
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

export async function readJsonFile(file: string): Promise<unknown> {
  const text = await files.read(file);
  return jsons.parse(text ?? "null");
}
