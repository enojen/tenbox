import { setDefaultTimeout } from "bun:test";
import { chmod } from "node:fs/promises";
import path from "node:path";
import { jsons, objects } from "../../domain/utils.ts";
import { files } from "../infra/files.ts";
import { type CliOutput, runInProcess } from "./inProcess.ts";

const CLI_TEST_TIMEOUT_MS = 30_000;
setDefaultTimeout(CLI_TEST_TIMEOUT_MS);

export type Json = Record<string, unknown>;

export interface CliRun extends CliOutput {
  json: Json;
}

export async function tenbox(
  args: string[],
  cwd: string,
  env: Record<string, string> = {},
): Promise<CliRun> {
  const output = await runInProcess({ args, cwd, env });
  const json = jsons.parse(output.out);
  if (!objects.isRecord(json))
    throw new Error(
      `stdout is not JSON (exit ${output.exitCode}):\n${output.out}\n--- stderr:\n${output.err}`,
    );
  return { ...output, json };
}

interface ClaudeCall {
  cwd: string;
  args: string[];
}

type FakeSessionKind = "background" | "interactive";

interface FakeSession {
  id: string;
  sessionId?: string;
  cwd: string;
  kind: FakeSessionKind;
  startedAt: number;
  state?: string;
  status?: string;
  pid?: number;
}

export interface FakeClaude {
  env: Record<string, string>;
  calls(): Promise<ClaudeCall[]>;
  setSessions(sessions: FakeSession[]): Promise<void>;
  failWith(stderr: string): Promise<void>;
}

const EXECUTABLE = 0o755;

export async function makeFakeClaude(root: string): Promise<FakeClaude> {
  const bin = path.join(root, "claude-bin");
  const callsFile = path.join(root, "claude.calls");
  const sessionsFile = path.join(root, "claude.sessions");
  const failFile = path.join(root, "claude.fail");
  const script = [
    "#!/bin/sh",
    `if [ -f "${failFile}" ]; then cat "${failFile}" >&2; exit 1; fi`,
    `printf '%s' "$PWD" >> "${callsFile}"`,
    `printf '\t%s' "$@" >> "${callsFile}"`,
    `printf '\n' >> "${callsFile}"`,
    `if [ "$1" = agents ]; then cat "${sessionsFile}" 2>/dev/null || echo '[]'; fi`,
    "",
  ].join("\n");
  await files.write(path.join(bin, "claude"), script);
  await chmod(path.join(bin, "claude"), EXECUTABLE);
  return {
    env: { PATH: `${bin}${path.delimiter}${process.env.PATH}` },
    calls: () => readCalls(callsFile),
    setSessions: (sessions) => files.write(sessionsFile, JSON.stringify(sessions)),
    failWith: (stderr) => files.write(failFile, stderr),
  };
}

async function readCalls(file: string): Promise<ClaudeCall[]> {
  const text = await files.read(file);
  const lines = (text ?? "").split("\n").filter((line) => line !== "");
  return lines.map((line) => {
    const [cwd = "", ...args] = line.split("\t");
    return { cwd, args };
  });
}

export async function failureCodes(argsList: string[][], cwd: string): Promise<unknown[][]> {
  const codes: unknown[][] = [];
  for (const args of argsList) {
    const run = await tenbox(args, cwd);
    codes.push([run.exitCode, run.json.code]);
  }
  return codes;
}
