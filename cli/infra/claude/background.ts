import { z } from "zod";
import { claudeError } from "../../../domain/errors/tools.ts";
import { jsons } from "../../../domain/utils.ts";
import { processes } from "../processes.ts";

export interface ClaudeStart {
  model?: string;
  addDir?: string;
  pluginDir: string;
  agent?: string;
  name: string;
  prompt: string;
}

export interface BackgroundSession {
  id: string;
  sessionId: string | null;
  cwd: string;
  startedAt: number;
  status: string | null;
}

export interface ClaudeRun {
  claude: string;
  cwd: string;
}

export const claude = {
  find,
  startBackground,
  listBackground,
  attach,
  stop,
};

const AgentListSchema = z.array(
  z.object({
    id: z.string().optional(),
    sessionId: z.string().optional(),
    cwd: z.string(),
    kind: z.string(),
    startedAt: z.number(),
    pid: z.number().optional(),
    status: z.string().nullable().optional(),
  }),
);

const BACKGROUND = "background";

const RUNNING_STATUSES = ["busy", "waiting"];

export function isBusy(session: BackgroundSession): boolean {
  return session.status !== null && RUNNING_STATUSES.includes(session.status);
}

const PERMISSION_MODE = "auto";

function find(): string | null {
  return processes.which("claude");
}

async function startBackground(run: ClaudeRun, start: ClaudeStart): Promise<void> {
  const args = [
    "--bg",
    ...optionalFlag("--model", start.model),
    ...optionalFlag("--add-dir", start.addDir),
    ...["--plugin-dir", start.pluginDir],
    ...optionalFlag("--agent", start.agent),
    ...["--permission-mode", PERMISSION_MODE, "-n", start.name, "--", start.prompt],
  ];
  await runChecked(run, args);
}

function optionalFlag(flag: string, value: string | undefined): string[] {
  return value === undefined ? [] : [flag, value];
}

async function listBackground(run: ClaudeRun): Promise<BackgroundSession[]> {
  const stdout = await runChecked(run, ["agents", "--json", "--cwd", run.cwd]);
  const result = jsons.check(AgentListSchema, stdout);
  if (!result.ok) throw claudeError("agents", "output is not a session list");
  const sessions: BackgroundSession[] = [];
  for (const { id, sessionId, cwd, kind, startedAt, pid, status } of result.value) {
    if (kind === BACKGROUND && id !== undefined && pid !== undefined && cwd === run.cwd) {
      sessions.push({ id, sessionId: sessionId ?? null, cwd, startedAt, status: status ?? null });
    }
  }
  return sessions;
}

async function attach(run: ClaudeRun, id: string): Promise<void> {
  const exitCode = await processes.runInTerminal([run.claude, "attach", id], { cwd: run.cwd });
  if (exitCode !== 0) throw claudeError("attach", `exit ${exitCode}`);
}

async function stop(run: ClaudeRun, id: string): Promise<void> {
  await runChecked(run, ["stop", id]);
}

async function runChecked(run: ClaudeRun, args: string[]): Promise<string> {
  const result = await processes.run([run.claude, ...args], { cwd: run.cwd });
  if (result.exitCode === 0) return result.stdout;
  const reason = result.stderr.trim() || result.stdout.trim();
  throw claudeError(args[0] ?? "", reason);
}
