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
  silenceTimeoutMs?: number;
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
  silenceTimedOut: boolean;
}

interface Stop {
  timedOut: boolean;
  silenceTimedOut: boolean;
}

interface Limits {
  stop: Stop;
  onOutput: () => void;
  clear: () => void;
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
  const limits = watchLimits(proc.pid, options);
  try {
    const [stdout, stderr, exitCode] = await Promise.all([
      readText(proc.stdout, limits.onOutput),
      readText(proc.stderr, limits.onOutput),
      proc.exited,
    ]);
    if (env().debug) logRun(cmd, options, exitCode, elapsedMs(started));
    return { exitCode, stdout, stderr, ...limits.stop };
  } finally {
    limits.clear();
    runningGroups.delete(proc.pid);
  }
}

function watchLimits(pid: number, options: ProcessOptions): Limits {
  const stop: Stop = { timedOut: false, silenceTimedOut: false };
  const stopGroup = (silenceTimedOut: boolean) => () => {
    if (stop.timedOut) return;
    stop.timedOut = true;
    stop.silenceTimedOut = silenceTimedOut;
    killGroup(pid);
  };
  const total = startTimer(options.timeoutMs, stopGroup(false));
  const silence = startTimer(options.silenceTimeoutMs, stopGroup(true));
  return {
    stop,
    onOutput: () => silence?.refresh(),
    clear: () => {
      clearTimeout(total);
      clearTimeout(silence);
    },
  };
}

function startTimer(ms: number | undefined, callback: () => void): Timer | undefined {
  if (!ms) return undefined;
  return setTimeout(callback, ms);
}

async function readText(stream: ReadableStream<Uint8Array>, onChunk: () => void): Promise<string> {
  const decoder = new TextDecoder();
  let text = "";
  for await (const chunk of stream) {
    onChunk();
    text += decoder.decode(chunk, { stream: true });
  }
  return text + decoder.decode();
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
