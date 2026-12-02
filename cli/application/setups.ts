import { setupError } from "../../domain/errors/manifests.ts";
import { durations } from "../../domain/utils.ts";
import { elapsedMs } from "../infra/clock.ts";
import { log } from "../infra/log.ts";
import { shell } from "../infra/shell.ts";

const SETUP_STATE = { ran: "ran", skipped: "skipped" } as const;

interface SetupRan {
  state: typeof SETUP_STATE.ran;
  command: string;
  exit_code: number;
  duration_ms: number;
}

interface SetupSkipped {
  state: typeof SETUP_STATE.skipped;
  reason: string;
}

export type SetupResult = SetupRan | SetupSkipped;

interface SetupRequest {
  taskWorktree: string;
  command: string | undefined;
  wanted: boolean;
}

export const setups = { run };

const SETUP_TIMEOUT_MINUTES = 15;
const SETUP_TIMEOUT_MS = SETUP_TIMEOUT_MINUTES * durations.MS_PER_MINUTE;
const SETUP_OUTPUT_TAIL_LINES = 30;

async function run(request: SetupRequest): Promise<SetupResult> {
  const { taskWorktree, command, wanted } = request;
  if (!wanted) return { state: SETUP_STATE.skipped, reason: "--no-setup" };
  if (!command) return { state: SETUP_STATE.skipped, reason: "no setup: in tenbox.yaml" };
  log(`tenbox start: setup: ${command}`);
  const started = performance.now();
  const result = await shell.run(command, { cwd: taskWorktree, timeoutMs: SETUP_TIMEOUT_MS });
  const duration_ms = elapsedMs(started);
  if (result.exitCode !== 0) {
    const output = result.output.split("\n").slice(-SETUP_OUTPUT_TAIL_LINES).join("\n");
    throw setupError(result.exitCode, command, output);
  }
  return { state: SETUP_STATE.ran, command, exit_code: result.exitCode, duration_ms };
}
