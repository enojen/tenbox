import path from "node:path";
import type { TaskId } from "../../domain/ids.ts";
import { checkRunLogFile, taskDirLink } from "../../domain/taskDirs.ts";
import { env } from "../infra/env.ts";
import { processes } from "../infra/processes.ts";

export const checkRuns = { start };

interface CheckRunStart {
  id: TaskId;
  sha: string;
  taskWorktree: string;
}

async function start(input: CheckRunStart): Promise<void> {
  const { id, sha, taskWorktree } = input;
  const main = path.join(env().tenboxRoot, "cli", "main.ts");
  const cmd = [process.execPath, main, "check-run", id, "--sha", sha];
  const logFile = checkRunLogFile(taskDirLink(taskWorktree), sha);
  await processes.startDetached(cmd, { cwd: taskWorktree, logFile });
}
