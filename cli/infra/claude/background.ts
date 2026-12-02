import { z } from "zod";
import { claudeError } from "../../../domain/errors/tools.ts";
import { jsons } from "../../../domain/utils.ts";
import { processes } from "../processes.ts";

/** What a task's background `claude` session starts with. */
export interface ClaudeStart {
  model: string;
  /** A dir outside the worktree that `claude` may read and write: the task dir. */
  addDir: string;
  /** The `-n` name of the session. */
  name: string;
  prompt: string;
}

/** One background session of `claude agents --json`. */
export interface BackgroundSession {
  /** The id that `claude attach` and `claude stop` take. */
  id: string;
  /** The full id, as `CLAUDE_CODE_SESSION_ID` in the commands the session runs. */
  sessionId: string | undefined;
  cwd: string;
  startedAt: number;
  /** True while the session works or waits for a person. */
  busy: boolean;
  /** The `state` of `claude agents`: working, blocked, done; `unknown` when it has none. */
  state: string;
  /** The session's process; it ends a little after `claude stop` returns. */
  pid: number;
}

/** A command run in one directory with the `claude` binary found in `PATH`. */
export interface ClaudeRun {
  claude: string;
  cwd: string;
}

/** The background session commands of the `claude` CLI. */
export const claude = {
  find,
  startBackground,
  listBackground,
  attach,
  stop,
};

/** The output of `claude agents --json`: interactive and background sessions. A session whose
 * process is gone, as after a reboot of the machine, is still listed, without a `pid`. */
const AgentListSchema = z.array(
  z.object({
    id: z.string().optional(),
    sessionId: z.string().optional(),
    cwd: z.string(),
    kind: z.string(),
    startedAt: z.number(),
    state: z.string().optional(),
    pid: z.number().optional(),
  }),
);

const BACKGROUND = "background";
const UNKNOWN_STATE = "unknown";

/** The `state` values of a session that a second build must not disturb. A `blocked` session waits
 * for a person, as a planner does after its plan, so it is not busy. */
const BUSY_STATES = ["working"];

/** The `claude` binary in `PATH`, or null. */
function find(): string | null {
  return processes.which("claude");
}

/**
 * `--bg` returns once the session runs. `--add-dir` takes several values, so `--` keeps the
 * prompt out of them.
 */
async function startBackground(run: ClaudeRun, start: ClaudeStart): Promise<void> {
  const args = ["--bg", "--model", start.model, "--add-dir", start.addDir];
  await runChecked(run, [...args, "-n", start.name, "--", start.prompt]);
}

/** The background sessions started in exactly `run.cwd` that still have a process; `--cwd` also
 * lists its subdirs, and a session without a `pid` cannot be stopped, attached or busy. */
async function listBackground(run: ClaudeRun): Promise<BackgroundSession[]> {
  const under = await listUnder(run);
  return under.filter((session) => session.cwd === run.cwd);
}

/** The background sessions started in `run.cwd` or any dir under it that still have a process. */
async function listUnder(run: ClaudeRun): Promise<BackgroundSession[]> {
  const stdout = await runChecked(run, ["agents", "--json", "--cwd", run.cwd]);
  const result = jsons.check(AgentListSchema, stdout);
  if (!result.ok) throw claudeError("agents", "output is not a session list");
  const sessions: BackgroundSession[] = [];
  for (const { id, sessionId, cwd, kind, startedAt, state, pid } of result.value) {
    if (kind === BACKGROUND && id !== undefined && pid !== undefined) {
      const known = state ?? UNKNOWN_STATE;
      sessions.push({
        id,
        sessionId,
        cwd,
        startedAt,
        busy: BUSY_STATES.includes(known),
        state: known,
        pid,
      });
    }
  }
  return sessions;
}

/** Opens the session in this terminal until the user leaves it. */
async function attach(run: ClaudeRun, id: string): Promise<void> {
  const code = await processes.runInTerminal([run.claude, "attach", id], { cwd: run.cwd });
  if (code !== 0) throw claudeError("attach", `exit ${code}`);
}

/** The conversation stays on disk. */
async function stop(run: ClaudeRun, id: string): Promise<void> {
  await runChecked(run, ["stop", id]);
}

/** Its stdout; throws with claude's stderr, such as "Workspace not trusted", on a non-zero exit. */
async function runChecked(run: ClaudeRun, args: string[]): Promise<string> {
  const result = await processes.run([run.claude, ...args], { cwd: run.cwd });
  if (result.exitCode === 0) return result.stdout;
  const reason = result.stderr.trim() || result.stdout.trim();
  throw claudeError(args[0] ?? "", reason);
}
