import { TenboxError } from "../../../domain/errors/index.ts";
import { noWorktreeError } from "../../../domain/errors/worktrees.ts";
import type { TaskId } from "../../../domain/ids.ts";
import { get } from "./get.ts";

export async function find(id: TaskId): Promise<string | null> {
  try {
    return await get(id);
  } catch (e) {
    if (e instanceof TenboxError && e.code === noWorktreeError(id).code) return null;
    throw e;
  }
}
