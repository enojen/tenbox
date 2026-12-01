import { spyOn } from "bun:test";
import { readTaskFile } from "../../domain/tasks.ts";
import { files } from "../infra/files.ts";

/** The `status` in a `task.json` file; null when it is missing. */
export async function readStatus(taskJson: string): Promise<string | null> {
  const text = await files.read(taskJson);
  return text === null ? null : readTaskFile(text, taskJson).status;
}

/** What `read` gave and what it wrote to stderr meanwhile. */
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
