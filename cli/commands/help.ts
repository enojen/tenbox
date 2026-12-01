import { usageError } from "../../domain/errors/usage.ts";

/** What `tenbox help <command>` prints and returns. */
export interface CommandHelp {
  ok: true;
  command: string;
  usage: string;
  help: string;
}

/** A command and its usage line, as `main.ts` lists them. */
interface HelpRequest {
  name: string;
  usage: string;
}

const TASK_DRAFT_HELP = `Flags:
  --title X, --why X, --what X, --done X   the four parts of the task text; all four are required
  --label L                                a label; repeat it for more
  --json '{ title, why, what, done, labels }'   the same as one JSON input, instead of the flags`;

/** The text of each command under its usage line; a command with no entry has no help. */
const COMMAND_TEXTS: Record<string, string> = {
  start: `Opens the task worktree and branch, the task dir and the background session of the worker agent.

Flags:
  --title "..."   the task title when the tracker has none
  --base <branch> the branch the task starts from; default the manifest base
  --no-setup      skip the manifest setup command
  --no-claude     do not start the background session
  --force         start even when the task branch is on origin (task-in-progress)

Output: { ok, task, title, project, worktree, branch, base, created, task_md, setup, tracker, claude }
  claude.state is started, exists, skipped or unavailable.

Example:
  tenbox start TEN-301`,

  queue: `Sets the tracker task to queued: it waits for a free slot and has no worktree yet.

Output: { ok, task, tracker }
  tracker.status is the status name set, or skipped when the tracker has no queued status.

Example:
  tenbox queue TEN-301`,

  check: `Runs the checks of the manifest in the task worktree and compares them with the baseline.

Flags:
  --tier T        fast or full; default fast
  --base <branch> the baseline branch
  --timeout S     seconds per check; default 600

Output: { ok, task, worktree, commit, base, checks, summary, file, tier }
  ok is false when a check has a new failure; the exit code stays 0.

Example:
  tenbox check TEN-301 --tier full`,

  close: `Cleans up a merged task: stops its session, removes the worktree and the branch.

Flags:
  --force   close a task whose PR is not merged

Output: { ok, task, project, forced, pull, session, worktree, branch, remote_branch, tracker }

Example:
  tenbox close TEN-301`,

  pr: `Pushes the task branch and creates or updates its PR with gh.

Flags:
  --ready   mark the PR ready for review; default draft
  --force   push although the last tenbox check ran on another commit than HEAD, or never
  --wait    wait for the CI checks of the pushed PR

Output: { ok, task, branch, state, pr, files?, ci? }
  state is created, updated, merged or conflict; pr is { number, url, draft } or null.
  state conflict: the branch conflicts with the base; files names the files and nothing is
  pushed. Next: merge origin/<base> into the branch with a merge commit (no force push),
  run tenbox check, then tenbox pr again.

Example:
  tenbox pr TEN-301 --ready`,

  attach: `Opens the background session of the task in your terminal.

Output: { ok, task, session }

Example:
  tenbox attach TEN-301`,

  agent: `Adds your coding agent in Tenport and sends it this computer's claude.ai login.

add <name>      adds a Claude Code agent; your first agent is your default
login [<name>]  sends ~/.claude/.credentials.json to the agent, the default one without a name;
                Tenport writes it to the Secret of the agent and never gives it back
The login sync (machines/login/) runs login whenever the file changes.

Output: add { ok, agent: { id, kind, name, default, login } }; login { ok, agent, changed }

Example:
  tenbox agent add personal && tenbox agent login`,
  task: `task new writes a task to the tracker of the project.

${TASK_DRAFT_HELP}
  --list <id>     another place: a ClickUp list id or a Linear team key
  --parent <id>   a subtask of that task (ClickUp, Linear); GitHub refuses both

Output: { ok, task, url, created }
  created is false when an open task with the same title exists.

Example:
  tenbox task new --title "Fix X" --why "..." --what "..." --done "..."`,

  report: `Opens an issue about Tenbox itself.

${TASK_DRAFT_HELP}
  --repo R   the repository: tenbox or tenyard; default tenbox

The issue names nothing of the project it was seen in (repo, owner, project id, tracker ids,
people, customers); write "a client project" instead.

Output: { ok, task, url, created }

Example:
  tenbox report --title "Bug" --why "..." --what "..." --done "..." --repo tenbox`,
};

/** The usage line and full help of one command; usage error when it has no text. */
export function commandHelp(request: HelpRequest): CommandHelp {
  const { name, usage } = request;
  const text = COMMAND_TEXTS[name];
  if (text === undefined) throw usageError(`no help for command: ${name}`);
  return { ok: true, command: name, usage, help: `${usage}\n\n${text}` };
}
