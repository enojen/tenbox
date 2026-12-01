# Tenbox reference

Tenbox is a small CLI around one tracker task: it opens the task worktree and a background
Claude Code session, runs the project's checks against a baseline, opens the pull request and
cleans up after the merge. Claude Code does the agent work; Tenbox adds a task layout on disk
and the steps an agent should not improvise.

This page describes what is built and how it runs today. Every statement here must be
true of the code. The target design is in [`docs/design.md`](design.md); it describes later
phases, not today's behaviour.

## How a task runs today

```
tenbox start TEN-301              worktree ~/wt/<project>/TEN-301, branch feat/TEN-301, .tenbox (a link to the task dir)
                                  with task.md and task.json, setup, tracker to in progress,
                                  claude --bg in the task worktree, started with /tenbox TEN-301
tenbox attach TEN-301             open the newest background session of the task in this terminal
tenbox check TEN-301              run the fast checks in the task worktree; only new failures fail
tenbox pr TEN-301 [--ready] [--force] [--wait]
                                  push the branch, create or update the PR
  merge on GitHub                 you merge
tenbox close TEN-301              outside the task worktree: pull the base, stop the task's background sessions,
                                  remove worktree and local branch, set the tracker to done, delete the remote branch
```

`tenbox start` starts one background `claude` session (`claude --bg`) in the task worktree with
the prompt `/tenbox <id>` and returns at once. `tenbox attach <id>` opens the newest one;
`claude agents` lists them. `claude --bg` refuses a workspace that Claude Code does not trust; a
task worktree of a trusted repository is trusted. No command plans, builds or reviews a task:
the session and the person do that work.

## The CLI: `tenbox`

TypeScript on Bun. Every command prints one JSON document on stdout; human text goes to
stderr. A failure prints `{ "ok": false, "error", "code" }` and exits 1, or 2 for a usage
error. `TENBOX_DEBUG=1` logs every spawned command and prints stacks. The flags, the input,
the output fields and an example of each command are in `tenbox help <command>`; this table
names the commands and keeps their behaviour.

| Command | Does |
|---|---|
| `tenbox help` | Without a command, prints the usage line of every command on stderr and `{ ok, commands }` on stdout; `tenbox help <command>` prints `{ ok, command, usage, help }` on stdout, and the same text on stderr: the flags and their meaning, the input shape, the output fields and one example. The texts live in `cli/commands/help.ts`; an unknown command is a usage error (exit 2). |
| `tenbox start` | Task worktree `~/wt/<project>/<id>` and branch from the base (for a new worktree with an `origin`, start first runs `git fetch origin <base>` and fast-forwards the local base to it, so the worktree starts at the remote base and a main checkout with the base checked out moves forward too; a failed fetch is one stderr line and the local base is kept), the task dir `~/.tenbox/<project id>/<id>/` with `task.md` (with the tracker's comments) and `task.json` from the tracker (or from `--title`; files that exist are kept), `project.json` `{ id, name }` in the project folder, and `.tenbox` in the worktree as an absolute symlink to the task dir (kept when it exists, also a real `.tenbox/` directory of an older task), the manifest `setup` command (not with `--no-setup`), tracker status to in progress. Then, in the task worktree, `claude --bg --model <model> --add-dir <task dir> -n <names.session> -- "/tenbox <id>"`, so `.tenbox` needs no permission prompt. `claude` in the output holds `session` (the `-n` name) and `state`: `started`; `exists` when `claude agents` lists a background session in the task worktree (none is started); `skipped` with `--no-claude`; `unavailable` without `claude` in `PATH`. When `claude --bg` fails, such as on an untrusted workspace, start fails with `claude` (exit 1) and Claude Code's message. Sets `worktree.baseRef: head` in the main checkout's `.claude/settings.local.json`. Writes `id:` to the main checkout's `tenbox.yaml` when it is missing. Before it creates a new worktree (not when it reuses one), start looks for another run of the task: with an `origin` and without `--force`, when `git ls-remote` finds the task branch on `origin`, it fails with `task-in-progress` (exit 1), and `details` `{ branch, pr }` names the branch and the URL of its open PR (from `gh pr list --head <branch>`; null without one, or when `gh` cannot answer, with one stderr line); a failed `ls-remote` is one stderr line and the start goes on. `--force` starts anyway. Start also checks that `tenbox.yaml` is committed on the base and has no local changes; otherwise it fails with `manifest-not-committed` (exit 1) and says to commit `tenbox.yaml` on the base, so a new id also needs a commit before the next start. Prints `{ ok, task, title, project, worktree, branch, base, created, task_md, setup, tracker: { kind, status }, claude: { session, state } }`; `created` is false for a worktree that existed. Safe to run twice |
| `tenbox queue` | Run in the project. Sets the tracker task to queued: it waits for a free slot and has no worktree or task dir yet; whoever keeps the queue runs it, and `tenbox start` later sets in progress. It changes no file. Prints `{ ok, task, tracker: { kind, status } }` with the real status name, or `skipped` when the tracker has no queued status (see [Tracker](#tracker)). Tracker `none` gives `no-tracker`, a tracker failure its own error (exit 1); without an id it is `usage` (exit 2) |
| `tenbox check` | Runs the manifest checks of one tier (default `fast`) in the task worktree and keeps only new failures (see below). A check with a new failure runs once more; a new failure line that only one of the two runs has is `flaky`: it is listed in the check's `flaky` array (always present) and does not fail the check. Writes `.tenbox/checks.json` (`.tenbox/checks-full.json` for `--tier full`) and `.tenbox/checks/<name>.log`, the output of each check; a new run of the tier overwrites them. Prints what it wrote: `{ ok, task, worktree, commit, base: { ref, sha }, checks, summary, file, tier }`, `commit` the `HEAD` of the task worktree, `file` the path of the result from the task worktree, and each check `{ name, cmd, exit_code, duration_ms, timed_out, failures, new_failures, flaky, fixed, baseline, log }`. `ok` is false when a check has a new failure; the exit code stays 0. `--timeout` is the seconds one run of a check may take (default 600). `--tier full` with no `full` checks prints `ok: true` with `checks: []`; any other tier is a usage error (exit 2). A manifest with no check in either tier gives `no-checks` (exit 1); a task with no worktree gives `no-worktree` (exit 1) |
| `tenbox attach` | Lists the sessions with `claude agents --json --cwd <task worktree>` and runs `claude attach <id>` in this terminal for the newest background session whose `cwd` is the task worktree. Prints `{ ok, task, session }` after you leave the session. Without one it fails with `no-session` (exit 1); without `claude` in `PATH` with `no-command` (exit 1). Tenbox stores no session id |
| `tenbox pr` | One PR per task, found by its branch (`gh pr list --head <branch> --state all`; the open one first). A dirty worktree is refused (`dirty`, exit 1). A task whose PR is `MERGED` gets state `merged` and is left alone. A branch with no commits ahead of the base is refused (`no-commits`, exit 1). When `.tenbox/checks.json` was not written at the task worktree's `HEAD` (or is missing), the command refuses with `checks-stale` (exit 1, nothing pushed; the message says to run `tenbox check`); `--force` skips that guard and nothing else. Then the branch is merged with `origin/<base>` in memory (`git fetch`, then `git merge-tree --write-tree`; skipped when `origin/<base>` does not exist): a conflict gives state `conflict` with `files` and the PR, if there is one, and pushes nothing; the next step is a merge of `origin/<base>` into the branch with a merge commit (no force push), `tenbox check`, then `tenbox pr` again. Else it runs `git push -u origin <branch>` and creates the PR (a draft unless `--ready`; state `created`) when the branch has no open PR, or sets the title and body of the open PR again (state `updated`; `--ready` marks a draft ready). The title is `<id> · <title>` with the title of `task.json`, or the id alone without one. The body is `## Checks` with the `summary` of `checks.json` under `### fast tier` and, when `checks-full.json` exists, of that file under `### full tier`. `--wait` then polls `gh pr checks <number>` every 10 s for a PR that was created or updated, up to 30 minutes, and adds `ci: { state, checks: [{ name, state, time, url }] }`; `state` is `pass`, `fail`, `pending` or `none` (no checks reported 2 minutes after the push). A `fail` or `cancel` check exits 1 with `ci-failed`, and a CI still pending at the deadline with `ci-timeout`; both carry the whole result in `details`. Without `--wait` there is no `ci` key and no `gh pr checks` call. A `gh pr list` output that does not fit its shape gives `gh` (exit 1) with the issues, for example `gh pr list failed: output does not fit: 0.isDraft: ...`. Prints `{ ok, task, branch, state, pr }`; `state` is `created`, `updated`, `merged` or `conflict` (with `files`, the conflicted files), and `pr` is `{ number, url, draft }`, or null for a conflicted branch with no PR. Tenbox never merges a PR: a person merges it on GitHub |
| `tenbox close` | Run in the project, outside the task worktree. Refuses, before it changes anything: a run from inside the task worktree (`in-task-worktree`, also with `--force`, because the close removes that directory), a dirty worktree (`dirty`), a branch not merged into the base (`unmerged`) and a PR merged as a merge commit whose branch head is not in `origin/<base>` (`merge-commit`: the merge commit has two parents, a squash or rebase merge has one; after a `git fetch origin` in the main checkout the head must be an ancestor of `origin/<base>`, and a failed fetch keeps the refusal; an accepted merge commit is closed like a squash merge, with the pull and the remote branch delete). `--force` skips the last three. Before the merged check, the close runs `git fetch origin <branch>` (in the task worktree, else in the main checkout) and fast-forwards the local branch when it is behind, so a PR head pushed from another clone counts as the branch head; a failed fetch (the remote branch is gone) is one stderr line and the close goes on. "Merged" comes from `gh pr view`: the PR is `MERGED` and the branch head is the PR head. Without a PR, or without `gh`, a test merge into the base decides, and one stderr line says so. When either would say `unmerged`, the close runs `git fetch origin` and a branch head that is an ancestor of `origin/<base>` still counts as merged: with a `MERGED` PR as a GitHub merge, otherwise as a git merge; a failed fetch or a head not in `origin/<base>` keeps `unmerged`. A task with no local branch counts as merged in git. Then, in this order: when GitHub says `MERGED` (not with `--force`, not for a git merge), `git pull --ff-only origin <base>` in the main checkout, only when that checkout has the base checked out (`pull: { base, state }`: `pulled`, `skipped` or `failed: <reason>`; a failed pull does not stop the close); it stops every background session of the task worktree with `claude stop`, so the transcripts stay (`session: { state }`: `stopped`, `skipped` with no session, no worktree or no `claude` in `PATH`, or `failed: <reason>` when `claude` fails; a session that `claude agents --json` lists without a `pid`, as after a reboot, has no process and counts as no session for `close`, `start` and `attach`); it removes the worktree and the local branch (`worktree: { path, state }` with `removed` or `skipped`, `branch: { name, state }` with `deleted` or `skipped`); it sets `status: closed` in `task.json` of the task dir, which stays; it sets the tracker to done (`tracker: { kind, status }`); after a GitHub merge it deletes `origin/<branch>` (`remote_branch: { name, state }`: `deleted`, `skipped` when it is already gone or not asked, or `failed: <reason>`). A step with nothing to do is skipped. Prints `{ ok, task, project, forced, pull, session, worktree, branch, remote_branch, tracker }` |
| `tenbox agent add` | `tenbox agent add <name>`: `POST <TENPORT_URL>/agents` with kind `claude-code` and the name. Your first agent is your default. Prints `{ ok, agent: { id, kind, name, default, login } }`; a name you have already is `agent-exists` (exit 1); without `TENPORT_URL` and `TENPORT_TOKEN` it is `no-tenport` before any request |
| `tenbox agent login` | `tenbox agent login [<name>]`: reads `~/.claude/.credentials.json` (`no-login`, exit 1, before any request when it is missing), finds the agent by its name, else your default agent, in `GET /agents` (`no-agent`, exit 1, when there is none), and sends the file text to `PUT /agents/{agent}/login`. Tenport writes it to the Secret `agent-<agent id>`, which the Job of a run of that agent reads, and never gives it back. Prints `{ ok, agent, changed }`, never the login. |
| `tenbox task new` | Run in the project. The tracker comes from the manifest of the checkout it runs in: in a task worktree that worktree's `tenbox.yaml` with the local layers, as `tenbox check` reads it; in the main checkout its own. Writes one task in the project's tracker with the house body, the three sections `**Why**`, `**What**` and `**Done when**`, and prints `{ ok, task, url, created }`. Before it writes, it looks for an open task with exactly the title (ignoring case) and, when one exists, prints that one with `created: false` and writes nothing. A missing or empty section, or a `--json` that is not JSON, is `bad-input` (exit 1) before any request. `--label` (repeatable, or `labels` in the JSON) adds labels; inside a Claude Code session (`CLAUDECODE` is set) the task gets the label `agent` too, so a person triages it. A label the tracker lacks is created (GitHub: `gh label create`; Linear: in the team; ClickUp tags need no step). `--list <id>` opens the task in another place than the manifest's: a ClickUp list id instead of `tracker.list`, a Linear team key instead of `tracker.team`; `--parent <id>` opens it as a subtask (ClickUp, in the parent's list) or sub-issue (Linear) of that task; the search for an open task with the title looks in that same place. GitHub Issues has neither and refuses both with `tracker-unsupported` (exit 1) before any request. Without a tracker it refuses with `no-tracker`. Where each tracker writes is under Tracker |
| `tenbox report` | For a bug or a missing piece of Tenbox itself, found while working in any project: the same draft as `tenbox task new`, written as a GitHub issue of `enojen/tenbox` (`--repo tenyard`: `enojen/tenyard`, for the cluster, the box and the Jobs) through `gh` and its login, whatever the project's tracker is, with the same duplicate check and the same `agent` label. The label is `bug` unless `--label` names a kind. The body ends with `Found by task <id> on tenbox <commit>.` (the id from `.tenbox/task.json` of the worktree the command runs in, `Found on tenbox <commit>.` outside one; the commit is the head of the tenbox checkout that runs) and holds nothing else from the project: no name, no path. The text the agent writes follows the same rule: it names nothing of the project it was seen in (repo, owner, project id, tracker ids, people, customers) and says "a client project" instead; the skill has the agent check the draft for such names before the person says yes. Anyone with a GitHub login may report; only a login with push access may set labels, so without it the issue gets none and its first line is `Suggested labels: bug, agent` for a person to set. Prints `{ ok, task, url, created }` like `tenbox task new` |

The base is the manifest `base`, `main` by default; `--base` overrides it for `start` and
`check`. Task ids are letters, digits, `_` and `-`.

**New failures only.** A check fails only on failure lines that the base commit does not
already have. The failure lines of the base (the baseline) are kept per project, check and
commit under `~/wt/.baselines/`. `tenbox check` uses the baseline of the base commit, else
the newest one it has. The base commit's own baseline is taken in a temporary detached worktree
at that commit (`setup`, then the check, then the worktree is removed) and saved; the check never
runs in the main checkout for a baseline. It is taken when there is no stored baseline at all,
and when a check has new failures against an older one, which lacks the failures main gained
since; the check is then judged again. A failed `setup` there stops the check with `setup`. Each
check result names its baseline: `{ sha, source, failures }`, `source` one of `exact`, `newest` or
`base` (taken in the temporary worktree); `main` and `none` only appear in older check results.

**Flaky.** A check with a new failure runs once more. A new failure is then a line that both runs
have, or the crash line (`exit N: ...`) of the second run. A new failure line that only one of the
two runs has is flaky: it failed once and passed once, so it does not fail the check, and it is
listed in `flaky` in the result and in `summary`. A failure line is compared without its colours,
its outer spaces and a trailing duration (`[8.00ms]`, `(12 ms)`, `in 3s`, `144ms`), so one test that fails in
both runs is one new failure and not flaky. A check with no new failure runs once.
The check log holds both outputs. The CI workflow runs `bun test` itself, not `tenbox check`, so
it has no rerun.

| Variable | Does |
|---|---|
| `TENBOX_HOME` | Where task dirs are kept; default `~/.tenbox` |
| `TENBOX_WT_ROOT` | The worktree root; default `~/wt` |
| `WTBASE_DIR` | Where baselines are kept; default `<worktree root>/.baselines` |
| `WTBASE_PATTERN` | The failure pattern when the manifest has none |
| `CLAUDE_CONFIG_DIR` | Claude Code's directory, where `tenbox agent login` reads `.credentials.json`; default `~/.claude` |
| `LINEAR_API_KEY` | The Linear key when the manifest has no `tracker.api_key` |
| `CLICKUP_API_KEY` | The ClickUp key when the manifest has no `tracker.api_key` |
| `TENBOX_DEBUG` | `1` logs spawned commands and prints stacks |
| `TENPORT_URL` | The Tenport server: the Tenport events and the agents; with `TENPORT_TOKEN` only |
| `TENPORT_TOKEN` | The `tbx_` token of your Tenport login, sent as `Authorization: Bearer` |

## Roles: `agents/`

`agents/` holds two Claude Code subagent files, `worker.md` and `reviewer.md`. Their text still
describes the old flow (plan, parts, rounds) and waits for a rewrite. No tenbox command links
them into `~/.claude/` or starts them.

## The skill: `skills/tenbox/`

`tenbox start` starts the task's session with the prompt `/tenbox <id>`, the `tenbox` skill of
`skills/tenbox/SKILL.md`. No tenbox command links the skill into `~/.claude/skills/`. When it
loads, it runs `tenbox help` for the commands of the installed tenbox; its `allowed-tools` let
`tenbox help *` run without a permission rule. The rest of its text still describes the old
commands (`plan`, `approve`, `build`, `decide`, `machine` and others) and waits for a rewrite.

Every project runs the tenbox of the main checkout of the Tenbox repo (`bun link`). So the main
checkout stays on one branch, `main`, and work happens only in task worktrees: half-done code
there never reaches another project. A merge plus `git pull` in the main checkout is the
release; the commit is the version.

## The babysitter skill: `skills/tenbox-babysitter/`

The skill still describes the old commands (`tenbox wait`, `tenbox machine run` and others) and
waits for a rewrite. The manifest key `babysitter:` names its project file; no tenbox code reads
it, and the manifest schema only checks that it is non-empty text (else `manifest`).

## Task files: `.tenbox/`

The files live in the task dir `~/.tenbox/<project id>/<id>/`. The task worktree has `.tenbox`, a
symlink to it, excluded from git (pattern `.tenbox`, no slash, so it matches a link):

```
.tenbox/
├ task.md           tenbox start: id, title, tracker, url, description, then `## Comments` (tracker comments, oldest first)
├ task.json         tenbox start: id, title, status, tracker, url (null without one)
│                   `status`: started (tenbox start), closed (tenbox close)
├ override.yaml     optional, written by hand: the last manifest layer
├ checks.json       tenbox check (fast tier): the last result; read by tenbox pr; one that is not
│                   JSON or misses a field is `bad-file` (exit 1)
├ checks-full.json  tenbox check --tier full: the last result; read by tenbox pr
└ checks/<name>.log the output of each check; both outputs when the check ran twice
```

The project folder `~/.tenbox/<project id>/` also holds `project.json` `{ id, name }` and the
outbox (see Tenport events). `tenbox close` keeps the task dir and removes the worktree, so
`.tenbox` goes with the worktree.

## The manifest: `tenbox.yaml`

```yaml
id: k7f3qa                       # 6 characters, a-z and 0-9; tenbox start adds it when missing; only in tenbox.yaml
project: tenbox                  # optional; default: the main checkout's directory name, or its parent's when it is `main`
base: main                       # optional: the branch tasks start from and merge into
setup: bun install               # optional: runs in a new task worktree
checks:                          # name: command; tenbox check runs them all (the fast tier)
  types: bunx tsc --noEmit
  unit: bun test cli domain
# checks:                        # or two tiers: tenbox check runs fast, tenbox check --tier full runs full
#   fast: { types: bunx tsc --noEmit, unit: bun test cli domain }
#   full: { e2e: bun test e2e }  # a name in both tiers is an error
model: sonnet                    # optional: the --model of the task's claude session; default sonnet
failure_pattern: "..."           # optional: a regex for a failure line; the default knows bun, vitest, jest and tsc
tracker: { kind: linear, team: TEN }   # none (default), linear, clickup or github; api_key here or LINEAR_API_KEY / CLICKUP_API_KEY; team: where tenbox task new writes
# tracker: { kind: clickup, list: "901234567", statuses: { in_progress: "doing", done: "complete" } }   # list: where tenbox task new writes; optional status names: queued, in_progress, review, done
names: { branch: "feat/{id}", session: "tenbox-{id}" }   # optional; these are the defaults; session is the claude -n name; an unknown key such as the old tmux is an error
babysitter: tenbox-babysitter.md # optional; the project file of the tenbox-babysitter skill; non-empty text; default tenbox-babysitter.md
```

**Tenport events.** With `TENPORT_URL` and `TENPORT_TOKEN` set, `tenbox start` sends
`task.started` after it sets the tracker status, and `tenbox close` sends `task.closed` as its
last step, to `POST <TENPORT_URL>/events` as a JSON array of one event: `{ id, at, type,
project, task }`, `id` a UUID v7, `at` the time, `project` the project id of `tenbox.yaml`;
`task.started` adds `title` (trimmed, cut to 200 characters, left out when empty) and `url` (the
tracker link, left out when it does not start with `http://` or `https://`). A close without a
project id sends nothing. Without both variables nothing is sent. Each event is first written to its own file in the
outbox, `~/.tenbox/<project id>/outbox/<event id>.json`, so a command that dies during the send
keeps it. Then the send sends every file of the outbox, one at a time and oldest first (the
UUID v7 file names sort by time), as it is: a file of a type this tenbox does not know goes too.
A file Tenport takes is removed. At the first that fails (no answer, or any answer but 2xx, 400 and 409)
that event and every later one stay, with one stderr line (`task event kept in the outbox:
...`). A 409 answer means Tenport knows the task's state already (a start of an open task, a
close of a closed one): the file is removed. A 400 answer, or a file that is not JSON, means
Tenport will never take it: the file is removed with one stderr line (`task event dropped:
...`). Two commands at the same time may send the same event; Tenport skips it by its id. The command's JSON and exit code stay the same.

Layers, later ones win: `tenbox.yaml` (task worktree, else main checkout), then
`tenbox.local.yaml` in the main checkout, then in the task worktree, then
`.tenbox/override.yaml`. `id` counts only in `tenbox.yaml`: in another layer it is an error
(`manifest`). An unknown top-level key is dropped without an error.

## Tracker

`none`: the task comes from `tenbox start --title`, and status changes are skipped.
`linear`: `tenbox start` reads the issue over Linear's GraphQL API and sets it to in
progress; `tenbox close` sets it to done.
`clickup`: the same over ClickUp's REST API v2, with the native task id (custom task ids such
as `WAG-12` are not supported). The statuses differ per list. In progress is the status named "in progress" and done is the
one named "done" (ignoring case). A project can name them with `tracker.statuses`
(`in_progress`, `done`). A name the list lacks is an error that lists the list's statuses and
shows the setting. `tenbox start` and `tenbox close` print the real status name in `status`
(or `skipped`, or `failed: <reason>`). The queued status (`tenbox queue`) is optional: it is the
status named "queued", or the name under `queued` of `tracker.statuses`. A list that lacks the
default name skips the change (`skipped`, no request that writes); a name the project set and the
list lacks is the error above. `tracker.statuses` also takes `review`; no command sets that
status today. Linear and GitHub skip queued (`skipped`).
`github`: the issues of the repository of the current directory, through `gh` and its login;
no key. The task id is the issue number (`tenbox start 23`, branch `feat/23` unless
`names.branch` says otherwise). In progress leaves the issue open and `status` shows `OPEN`;
done closes it and shows `CLOSED` (an issue the merged PR closed already is not an error). A
`gh` failure, such as an unknown number or no login, fails the command with `gh` and gh's
message.

`tenbox task new` writes through `create` of the port, after `findOpen` looked for an open task
with the same title (`tenbox report` uses the `github` adapter on `enojen/tenbox` or
`enojen/tenyard`, whatever the project's tracker is). `github`: `gh issue create` in the
repository of the current directory, or in the `--repo` of a report, the id is the issue number;
the search is `gh issue list --state open --search "in:title <title>"`, the exact match is
Tenbox's; before the labels it asks `gh api repos/<repo>` for `permissions.push`, and a login
without it sets no label and gets them as the first line of the body. `linear`: `issueCreate`
in the team `tracker.team` names by its key; without the setting the command refuses with
`tracker` and names it; the search is the team's issues with the exact title whose state is not
completed or canceled; with `--parent`, Linear first reads the parent issue and sends its id as
`parentId`. `clickup`: `POST /list/<tracker.list>/task` with the body as
`markdown_description` and the labels as tags; without `tracker.list` the command refuses with
`tracker` and names it; the search reads the open tasks of the list (one page). With `--parent`,
ClickUp first reads the parent task, writes to its list with `parent` in the body, and the search
reads that list with `subtasks=true`. `none` refuses with `no-tracker`.

The `Tracker` port has `comments`: `tenbox start` appends the comments of a tracker task to `task.md`
under `## Comments`, oldest first, each as `### <author> · <date>` and its body (top-level
comments, one page: Linear 250, ClickUp 25 newest, GitHub all; `none` and `--title` have none, and a task
without comments gets no section). A failed read fails the start.

## Repository layout

```
domain/       pure code: ids, failure lines, manifest schema, Tenport events, the Tracker port,
              taskDirs.ts (every path under ~/.tenbox), errors/
cli/          the tenbox CLI; entry cli/main.ts (layers: see CLAUDE.md)
  commands/     one file per CLI command
  application/  use cases
  infra/        git, gh, shell, files, env, baselines on disk, http, tenport, claude/ (Claude Code), tracker/ adapters
  test/         temporary projects and the CLI runner for tests
agents/       worker.md, reviewer.md
skills/       tenbox/SKILL.md, the skill for a session in any project; tenbox-babysitter/
              (SKILL.md, references/)
rules/        the Biome GritQL plugins of the lint check
machines/     the box image (k8s/) and the login sync (login/); see machines/README.md
docs/         design.md (the target design), reference.md, the icon
```

CI (`.github/workflows/ci.yml`) runs the typecheck, the tests, `biome check` and knip on each
pull request, on `ubuntu-latest`.

## Machines: `machines/`

`machines/k8s/` is the box image, a container that runs one tenbox command of a task in a pod:
the `box` workflow pushes it to the private `ghcr.io/enojen/tenbox-box` (`:latest` and `:<sha>`)
on every merge to main. No tenbox command starts a run on the cluster today, and `boot.sh` of
the image still calls `tenbox install`, which is gone; the image waits for a rewrite. The
login sync, `machines/login/`, runs `tenbox agent login` whenever `~/.claude/.credentials.json`
changes: [Tenport](https://github.com/enojen/tenport) writes the login to the Secret of your
agent, and the computer needs no kubeconfig. The line between the repositories: what is inside
the box (this image) belongs to Tenbox; where and how the box runs (the cluster, the Job, the
bucket) belongs to [Tenyard](https://github.com/enojen/tenyard). See
[`machines/README.md`](../machines/README.md).
