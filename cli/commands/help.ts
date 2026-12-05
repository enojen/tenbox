export interface CommandHelp {
  ok: true;
  command: string;
  usage: string;
  help: string;
}

interface HelpRequest {
  name: CommandName;
  usage: string;
}

const COMMAND_TEXTS = {
  start: `Opens the task worktree and branch, the task dir and the background session of the worker agent.

Flags:
  --base <branch> the branch the task starts from; default the manifest base
  --no-setup      skip the manifest setup command
  --no-claude     do not start the background session
  --force         start even when the task branch is on origin (task-in-progress)

Output: { ok, task, project, worktree, branch, base, created, setup, claude }
  claude.state is started, exists, skipped or unavailable.
  Writes the event task.started, with branch and base, to .tenbox/events/.

Example:
  tenbox start TEN-301`,

  check: `Runs the checks of the manifest in the task worktree; a failed check runs once more.

Flags:
  --tier T        fast or full; default fast
  --timeout S     seconds per check; default 600

Output: { ok, task, task_worktree, commit, checks, summary, tier }
  ok is false when a check failed in both runs; flaky is true when it passed on the rerun.
  The exit code stays 0. Writes the event check.finished to .tenbox/events/.

Example:
  tenbox check TEN-301 --tier full`,

  close: `Cleans up a merged task: stops its session, removes the worktree and the branch.

Flags:
  --force   close a task with uncommitted changes, an unmerged branch or a merge commit
            whose branch head is not in the base; never from inside the task worktree

Output: { ok, task, project, forced, pull, session, worktree, branch, remote_branch }
  Writes the event task.closed to the event log in the task dir, which stays.

Example:
  tenbox close TEN-301`,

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

  report: `Sends a bug or a missing piece of Tenbox or Tenyard to Tenport as a report. The report
waits in Tenport until a person opens it as a GitHub issue or dismisses it.

Flags:
  --title X, --why X, --what X, --done X   the text of the report; all four are required
  --evidence X    what shows the bug: the command you ran, the output you saw, and the steps
                  to see it again; required
  --label L       a label; repeat it for more; without a kind (bug, feature, enhancement,
                  docs, chore) the issue gets bug
  --repo R        tenbox, or tenyard for the cluster, the box and the Jobs; default tenbox
  --json '{ title, why, what, done, evidence, labels }'   the same as one JSON input, instead
                  of the flags

Tenbox adds the task id (inside a task worktree), the project id of tenbox.yaml, the commit of
this tenbox, and from_agent inside a Claude Code session. The text names nothing of the project
it was seen in (repo, owner, project id, tracker ids, people, customers); write "a client
project" instead.

Output: { ok, report, state }; state is new.

Example:
  tenbox report --title "Bug" --why "..." --what "..." --done "..." --evidence "$ tenbox check ..."`,
};

export type CommandName = keyof typeof COMMAND_TEXTS;

export function commandHelp(request: HelpRequest): CommandHelp {
  const { name, usage } = request;
  return { ok: true, command: name, usage, help: `${usage}\n\n${COMMAND_TEXTS[name]}` };
}
