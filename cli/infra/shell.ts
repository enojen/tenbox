import { processes } from "./processes.ts";

const TIMEOUT_EXIT_CODE = 124;

export interface ShellResult {
  exitCode: number;
  output: string;
  timedOut: boolean;
}

interface ShellOptions {
  cwd: string;
  timeoutMs: number;
}

export const shell = { run };

async function run(command: string, options: ShellOptions): Promise<ShellResult> {
  const result = await processes.run(["sh", "-c", `( ${command}\n) 2>&1`], options);
  const exitCode = result.timedOut ? TIMEOUT_EXIT_CODE : result.exitCode;
  return { exitCode, output: result.stdout, timedOut: result.timedOut };
}
