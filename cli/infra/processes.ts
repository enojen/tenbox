import { closeSync, openSync } from "node:fs";
import type { TenboxError } from "../../domain/errors/index.ts";
import { noCommandError, noDirError } from "../../domain/errors/tools.ts";
import { elapsedMs } from "./clock.ts";
import { env } from "./env.ts";
import { files } from "./files.ts";
import { log } from "./log.ts";
import { hasErrorCode } from "./nodeErrors.ts";

interface ProcessOptions {
  cwd?: string;
  timeoutMs?: number;
  env?: Record<string, string>;
}

interface TerminalOptions {
  cwd: string;
}

export interface ProcessResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

const ENOENT = "ENOENT";

const runningGroups = new Set<number>();

export const processes = { run, runInTerminal, startDetached, stopAll, which };

function which(name: string): string | null {
  const path = process.env.PATH;
  if (path === undefined) return Bun.which(name);
  return Bun.which(name, { PATH: path });
}

async function run(cmd: string[], options: ProcessOptions = {}): Promise<ProcessResult> {
  const started = performance.now();
  const proc = await start(cmd, options);
  runningGroups.add(proc.pid);
  let timedOut = false;
  const timer = options.timeoutMs
    ? setTimeout(() => {
        timedOut = true;
        killGroup(proc.pid);
      }, options.timeoutMs)
    : undefined;
  try {
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    if (env().debug) logRun(cmd, options, exitCode, elapsedMs(started));
    return { exitCode, stdout, stderr, timedOut };
  } finally {
    clearTimeout(timer);
    runningGroups.delete(proc.pid);
  }
}

function runInTerminal(cmd: string[], options: TerminalOptions): Promise<number> {
  const proc = Bun.spawn(cmd, {
    cwd: options.cwd,
    env: { ...process.env },
    stdio: ["inherit", "inherit", "inherit"],
  });
  return proc.exited;
}

interface DetachedOptions {
  cwd: string;
  logFile: string;
}

async function startDetached(cmd: string[], options: DetachedOptions): Promise<void> {
  const { cwd, logFile } = options;
  await files.write(logFile, "");
  const output = openSync(logFile, "a");
  try {
    const proc = Bun.spawn(cmd, {
      cwd,
      env: { ...process.env },
      stdin: "ignore",
      stdout: output,
      stderr: output,
      detached: true,
    });
    proc.unref();
  } finally {
    closeSync(output);
  }
}

async function start(
  cmd: string[],
  options: ProcessOptions,
): Promise<Bun.Subprocess<"ignore", "pipe", "pipe">> {
  try {
    return Bun.spawn(cmd, {
      cwd: options.cwd ?? process.cwd(),
      env: { ...process.env, ...options.env },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      detached: true,
    });
  } catch (e) {
    if (!hasErrorCode(e, [ENOENT])) throw e;
    const error = await missingError(cmd, options.cwd);
    throw error;
  }
}

async function missingError(cmd: string[], cwd: string | undefined): Promise<TenboxError> {
  if (cwd !== undefined) {
    const cwdIsDir = await files.isDir(cwd);
    if (!cwdIsDir) return noDirError(cwd);
  }
  return noCommandError(cmd[0]);
}

function logRun(cmd: string[], options: ProcessOptions, exitCode: number, ms: number): void {
  log(
    `tenbox: run ${cmd.join(" ")} (cwd ${options.cwd ?? process.cwd()}) exit ${exitCode} in ${ms} ms`,
  );
}

function stopAll(): void {
  for (const pid of runningGroups) killGroup(pid);
}

function killGroup(pid: number): void {
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    return;
  }
}
