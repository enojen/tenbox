# Tenbox reference

Tenbox is a small CLI around one task: it opens the task worktree and a background
Claude Code session, runs the project's checks and cleans up after the merge. Tenport opens
the pull request. Claude Code does the agent work; Tenbox adds a task layout on disk
and the steps an agent should not improvise.

This page describes what is built and how it runs today. Every statement here must be
true of the code. An earlier target design is in [`docs/design.md`](design.md); it is not
today's behaviour.

## How a task runs today

```
tenbox start TEN-301              worktree ~/wt/<project>/TEN-301, branch feat/TEN-301, .tenbox (a link to the task dir),
                                  setup,
                                  claude --bg in the task worktree as tenbox:worker, started with /tenbox:tenbox TEN-301
tenbox attach TEN-301             open the newest background session of the task in this terminal
tenbox check TEN-301              run the fast checks in the task worktree; a failed check runs once more
tenbox done TEN-301               push the branch, ask Tenport to pass the gate, then start the next step
tenbox next TEN-301               start the step that Tenport names: worker, check, try, pr-worker or none
  merge on GitHub                 you merge the pull request that Tenport opened
tenbox close TEN-301              outside the task worktree: pull the base, stop the task's background sessions,
                                  remove worktree and local branch, delete the remote branch
```

`tenbox start` starts one background `claude` session (`claude --bg`) in the task worktree with
the Tenbox plugin, the agent `tenbox:worker` and the prompt `/tenbox:tenbox <id>`, and returns at
once. `tenbox attach <id>` opens the newest one;
`claude agents` lists them. `claude --bg` refuses a workspace that Claude Code does not trust, so before it
starts a session `tenbox start` and `tenbox lane start` mark the folder they made as trusted
(`projects[<real path>].hasTrustDialogAccepted: true` in `.claude.json`, in `CLAUDE_CONFIG_DIR`
when it is set, else in the home directory), and `tenbox close` removes that entry. No command plans, builds or reviews a task:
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
| `tenbox start` | Task worktree `~/wt/<project>/<id>` and branch from the base (for a new worktree with an `origin`, start first runs `git fetch origin <base>` and fast-forwards the local base to it, so the worktree starts at the remote base and a main checkout with the base checked out moves forward too; a failed fetch is one stderr line and the local base is kept), the task dir `~/.tenbox/<project id>/<id>/` (at first empty; `task.started` goes to Tenport), and `.tenbox` in the worktree as an absolute symlink to the task dir (kept when it exists, also a real `.tenbox/` directory of an older task), the manifest `setup` command (not with `--no-setup`; a setup that runs longer than 15 minutes is stopped and fails with exit code 124). Then, in the task worktree, `claude --bg --model <model> --add-dir <task dir> --plugin-dir <tenbox checkout> --agent tenbox:worker --permission-mode auto -n <names.session> -- "/tenbox:tenbox <id>"`, so `.tenbox` needs no permission prompt; the tenbox checkout is the checkout of the tenbox that runs (see "The plugin"). `agent` in the output holds `session` (the `-n` name) and `state`: `started`; `exists` when `claude agents` lists a background session in the task worktree (none is started); `skipped` with `--no-claude`; `unavailable` without `claude` in `PATH`. Before `claude --bg`, start marks the task worktree as trusted in Claude Code's `.claude.json`: it reads the file, changes the one project entry, and writes a temp file next to it and renames it, so every other key stays; a missing file is made with that one key; a second start changes nothing. When `claude --bg` fails, start fails with `claude` (exit 1) and Claude Code's message. Writes `id:` to the main checkout's `tenbox.yaml` when it is missing. Before it creates a new worktree (not when it reuses one), start looks for another run of the task: with an `origin` and without `--force`, when `git ls-remote` finds the task branch on `origin`, it fails with `task-in-progress` (exit 1), and `details` `{ branch }` names the branch; a failed `ls-remote` is one stderr line and the start goes on. `--force` starts anyway. Before anything else (before the worktree, and before `manifest-not-committed`), a task that has no `task.started` yet is checked against the lane order: start reads `waits_for` from the task state (`GET /tasks/{task}/state`, the answer it asks for anyway; Tenport gives the first task of the lane order that the task waits for and that is not `closed`, as `{ project, project_name, task }`, or null) and reads no lane; when it is set, start fails with `task-waiting` (exit 1), `task <id> waits for <project name>/<task>, which is not closed`, `details` `{ waited_task }`, and makes no worktree and writes no event; `--force` skips this check too (only the user uses it, never a worker). A task that is in no lane is not checked. A task that runs on the cluster (the `runs_on` of its task state, from its `task.started`, is `cluster`) is no other run: with its branch on `origin`, start fetches `origin` and makes the task worktree from `origin/<branch>` with the commits of the branch, writes no second `task.started` and goes on with setup and the session; this is how a later worker agent pod continues the task. With its branch not on `origin`, start makes a new branch from the base of its `task.started` and also writes no second `task.started`: start reads the task state from Tenport first (see "Reading the task state", without a head), and a task whose state has a `base`, from its `task.started`, gets no other. Start also checks that `tenbox.yaml` is committed on the base and has no local changes; otherwise it fails with `manifest-not-committed` (exit 1) and says to commit `tenbox.yaml` on the base, so a new id also needs a commit before the next start. A task worktree path that exists but is not a git worktree fails with `not-worktree` (exit 1). Prints `{ ok, task, project, worktree, branch, base, created, setup, agent: { session, state } }`; `created` is false for a worktree that existed. Safe to run twice |
| `tenbox start --cluster` | `tenbox start <id> --cluster [--base <branch>] [--force]`: starts a task on the cluster. It makes no worktree and no session here: it checks `waits_for` of the task state first, asked once with `GET /tasks/{task}/state`, as `tenbox start` does (`task-waiting`; `--force` skips it), then the manifest as `tenbox start` does, sends `task.started` `{ branch, base, runs_on: "cluster" }` to Tenport (when Tenport refuses it because the task is started already, it stops with `task-in-progress`, and the error names `tenbox next <id>` for a stopped worker and a new task with `--base` for a correction after the PR), and asks Tenport for a worker agent run (`POST <TENPORT_URL>/runs` with `project`, `task`, `kind: "worker-agent"` and `command: ["tenbox", "start", <id>]`). Prints `{ ok, task, project, branch, base, run }`, `run` the name of the run. Without `TENPORT_URL` and `TENPORT_TOKEN` it is `no-tenport` |
| `tenbox check` | Runs the manifest checks of one tier (default `fast`) in the task worktree (see "Flaky" below). Writes `.tenbox/checks/<name>.log`, the output of each check; a new run overwrites it. Then it writes the event `check.finished` `{ sha, tier, checks }` (`sha` the `HEAD` of the task worktree; see "Tenport events"), `checks` the raw outcome of each check: `{ name, command, exit_code, rerun_exit_code, duration_ms, timed_out, log, output }`, `exit_code` of the first run (124 when it timed out), `rerun_exit_code` of the rerun or null when there was none, `timed_out` of the last run, `output` the last 64 KiB of the output of the last run. Tenport judges them: it writes `ok`, `summary` and `output` into the stored event, and the check reads that event back (`GET /tasks/{task}/events`, the event with its `id`). A manifest without `id` is `manifest` (exit 1). Prints `{ ok, task, task_worktree, sha, checks, summary, tier }`, `task_worktree` the path of the task worktree, `sha` the `HEAD` of the task worktree, each check as in the event without `output`, and `ok` and `summary` as Tenport wrote them: `ok` is false when a check failed; the exit code stays 0. `summary` names each failed check with its log, or says that all pass, then names each flaky check. `--timeout` is the seconds one run of a check may take, a whole number greater than 0 (default 600). `--tier full` with no `full` checks prints `ok: true` with `checks: []`; any other tier is a usage error (exit 2). A manifest with no check in either tier gives `no-checks` (exit 1); a task with no worktree gives `no-worktree` (exit 1) |
| `tenbox attach` | Lists the sessions with `claude agents --json --cwd <task worktree>` and runs `claude attach <id>` in this terminal for the newest background session whose `cwd` is the task worktree. Prints `{ ok, task, session }` after you leave the session. Without one it fails with `no-session` (exit 1); without `claude` in `PATH` with `no-command` (exit 1). Tenbox stores no session id |
| `tenbox close` | Run in the project, outside the task worktree. Tenport closes a task by itself when its PR is merged; the close then still removes the worktree and the branch and succeeds (see its last step). Refuses, before it changes anything: a run from inside the task worktree (`in-task-worktree`, also with `--force`, because the close removes that directory), a dirty worktree (`dirty-worktree`), a task with no pull request in Tenport (`no-pull-request`; also a project without an id) and a pull request that is not merged (`unmerged`). "Merged" comes from Tenport: `GET /pull-requests?project=<id>&task=<task>&limit=1` gives the newest pull request of the task; its `state` must be `merged`, and the local branch head, when there is a local branch, must be its `head_sha` (a commit after the pull request head is `unmerged`). `--force` skips the last three and asks Tenport nothing. Before the head comparison, the close runs `git fetch origin <branch>` (in the task worktree, else in the main checkout) and fast-forwards the local branch when it is behind, so a pull request head pushed from another clone counts as the branch head; a failed fetch (the remote branch is gone) is one stderr line and the close goes on. A worktree folder that is not a git worktree (a stray folder with only `.tenbox` in it, left by a session that stopped after an earlier close) is no worktree: the dirty check and the removal skip it, so a second close does not fail. Then, in this order: when the pull request is merged (not with `--force`), `git pull --ff-only origin <base>` in the main checkout, only when that checkout has the base checked out (`pull: { base, state }`: `pulled`, `skipped` or `failed: <reason>`; a failed pull does not stop the close); it stops every background session of the task worktree with `claude stop`, so the transcripts stay; it writes `session.stopped` `{ session, reason: "close" }` for each session it stopped, because the `SessionEnd` hook cannot find the removed worktree (`session: { state }`: `stopped`, `skipped` with no session, no worktree or no `claude` in `PATH`, or `failed: <reason>` when `claude` fails; then it stops the sessions of the try dir the same way (`try_session: { state }`, the dir is made again for the call and removed after it, so a try session whose dir is gone is found); a session that `claude agents --json` lists without a `pid`, as after a reboot, has no process and counts as no session for `close`, `start` and `attach`); it removes the worktree and the local branch (`worktree: { path, state }` with `removed` or `skipped`, `branch: { name, state }` with `deleted` or `skipped`); the task dir stays; after a merged pull request, or with `--force` for a task with no local branch, it deletes `origin/<branch>` (`remote_branch: { name, state }`: `deleted`, `skipped` when it is already gone or not asked, or `failed: <reason>`). A step with nothing to do is skipped. Last it sends `task.closed`; when Tenport refuses it with 409 `event-refused` (the task is closed already, as on a second close), one stderr line says so and the close still succeeds; any other error fails the close. Prints `{ ok, task, project, forced, pull, session, try_session, worktree, branch, remote_branch }`. Before it removes the task worktree it removes the entry of that folder (its real path) from `projects` in Claude Code's `.claude.json` and keeps every other key; a missing file or entry changes nothing |
| `tenbox agent add` | `tenbox agent add <name>`: `POST <TENPORT_URL>/agents` with kind `claude-code` and the name. Your first agent is your default. Prints `{ ok, agent: { id, kind, name, default, login } }`; a name you have already is `agent-exists` (exit 1); without `TENPORT_URL` and `TENPORT_TOKEN` it is `no-tenport` before any request |
| `tenbox agent login` | `tenbox agent login [<name>]`: reads `~/.claude/.credentials.json` (`no-login`, exit 1, before any request when it is missing), finds the agent by its name, else your default agent, in `GET /agents` (`no-agent`, exit 1, when there is none), and sends the file text to `PUT /agents/{agent}/login`. Tenport writes it to the Secret `agent-<agent id>`, which the Job of a run of that agent reads, and never gives it back. Prints `{ ok, agent, changed }`, never the login. |
| `tenbox record` | The records of the worker agent, each written as an event (see "Tenport events") in the task worktree of `<id>`: `tenbox record intent <id> --goal G [--behaviour B]… [--new-file P]…` writes `intent.written` `{ goal, behaviours, new_files }` (empty lists without the flags); `tenbox record decision <id> --text T` writes `decision.made` `{ text }`; `tenbox record note <id> --text T` writes `note.added` `{ text }`. A missing or blank flag, a blank `--behaviour` or `--new-file`, or another kind is a usage error (exit 2) and writes nothing; a task with no worktree is `no-worktree`, a `tenbox.yaml` without `id` is `manifest` (exit 1). Prints `{ ok, task, event }`, `event` the event as sent to Tenport |
| `tenbox proof` | `tenbox proof <id> --behaviour B --file F --test T --failure X`: the proof of one behaviour of the intent, the test that failed before the change (`--failure`, how it failed) and passes after it. Writes `proof.recorded` `{ behaviour, file, test, failure }`; all four flags are required and not blank (else usage, exit 2). Errors and output as `tenbox record` |
| `tenbox try write` | `tenbox try write <id> --scenario S [--scenario S]...` writes `try.written` `{ scenarios }`; `tenbox try write <id> --none --reason R` writes `try.written` `{ none: true, reason }`, the Try record "no Try". When the manifest has `try.code`, `--none` first reads the files that the task changed (`git diff --name-only <base>...HEAD` in the task worktree, the uncommitted and the untracked files too) and is `try-needed` (exit 1, `details` `{ files }`, nothing written) when one of them matches a glob of `try.code`; a manifest with `try:` and no `try.code` never refuses. Give one of the two forms: both together, or neither, is a usage error (exit 2). Errors and output as `tenbox record` |
| `tenbox try show` | `tenbox try show <id>`: what the try agent needs; it reads the task state (see "Reading the task state") and, from `compose.yaml` at the `sha` of the last `gate.passed`, the address. Prints `{ ok, task, worktree, scenarios, address, sidecar, database, guide }`; `worktree` is the path of the task worktree (a try agent that tries Tenbox itself runs `bun <worktree>/cli/main.ts`); `sidecar` is `http://<host>:<port>` of the try sidecar's own paths, the port that Docker published for it (`docker compose -p tenbox-<project>-<id> port <service> 7701`); `database` is the `try.database` of the manifest (`{ service, path }`) or null; `guide` is the text of `docs/try.md` at the same `sha`, the Try guide of the project (its keys, users and Try paths), or null when the project has none; `address` is `http://localhost:<port>` of the first host port that a service with `build:` in `compose.yaml` publishes, or of the service that `try.service` of the manifest names (see "Try" below) (a service with `ports` `"8080:3000"` gives `8080`; a service with `image:` only, such as a database, never gives the address). It finds the task worktree from any directory, so the try agent runs it outside the project. In a try agent pod (the env has `TENBOX_ADDRESS` and `TENBOX_SIDECAR`, set by the Tenyard template) there is no task worktree and no docker: the task worktree is the clone at the sha, `~/repo` (`$HOME/repo`), `address` and `sidecar` are the two env values, and `compose.yaml`, `tenbox.yaml` and `docs/try.md` come from the clone; `tenbox try scenario` calls that sidecar, and `tenbox try logs` prints no lines. With no `gate.passed` it is `no-gate` (exit 1) |
| `tenbox try logs` | `tenbox try logs <id> [--since T]`: the log lines of the running project, `docker compose -p tenbox-<project>-<id> logs --no-log-prefix [--since T]`; `T` as docker takes it (`2m`, a timestamp). Prints `{ ok, task, lines }` and writes `try.logs_read` `{ sha, since, lines, scenario }` (`since` null without `--since`; `scenario` the started scenario, from `GET <sidecar>/scenario`, null before the first start; a Try record). A sidecar that does not answer is `try-sidecar` (exit 1). Finds the task worktree from any directory. With no `gate.passed` it is `no-gate` (exit 1) |
| `tenbox try scenario` | `tenbox try scenario <id> <number> --start` starts a scenario: it sends `POST <sidecar>/scenario` `{ scenario }`, writes no event and prints `{ ok, task, scenario }`; every call, query and log read that starts after it belongs to that scenario, until the next start. With `--error` it is `usage` (exit 2); a sidecar that does not answer with 204 is `try-sidecar` (exit 1). `tenbox try scenario <id> <number> [--error E]...`: the report of one scenario, `<number>` its place in the last `try.written`, 1 for the first (another number is `usage`, exit 2). It first sends the new records of the try sidecar (see "Try records"); a scenario with no record of its own, no record of the sidecar and no `try.logs_read` since the last `gate.passed` with its `scenario`, is `scenario-without-records` (exit 1, `details` `{ scenario }`) and the report is not written. Then it reads the log lines of each call of the scenario (the lines with its `request_id`): each `ERROR` line is an error `log ERROR in <METHOD> <path>: <message>` after the `--error` ones, each `WARN` line a warning `log WARN in <METHOD> <path>: <message>` (the `level` and `fields.message` of a JSON line, then `: <fields.error>` when the line has one); a query that one call runs 3 times or more is a warning `N+1 in <METHOD> <path>: <summary> ran <n> times` (a query is a line with `fields.summary` and `fields.db.statement`, as sqlx logs it at `sqlx::query=debug`; two queries are the same when their `db.statement` is, or their `summary` when it is empty). When the manifest has `try.database`, it then asks the plan of each query with a `where` of these calls, once per query, through the sidecar: `POST <sidecar>/db` with `/* tenbox */ EXPLAIN QUERY PLAN <query>`; each plan line `SCAN <table>` with no `USING` is a warning `SCAN in <METHOD> <path>: <summary> reads the whole table <table>`. A query record of the sidecar whose `sql` starts with `/* tenbox */` is Tenbox's own: it is never sent as `try.db_queried` and is no record of a scenario. Writes `try.scenario_finished` `{ sha, scenario, text, ok, errors, warnings }` (`text` the scenario, `ok` true with no error) and prints `{ ok, task, event }`. A scenario may be reported again; `tenbox try done` takes the last report. With no `gate.passed` it is `no-gate` (exit 1) |
| `tenbox try done` | `tenbox try done <id> [--error E]...`: the end of a Try run. Each scenario of the last `try.written` needs a `try.scenario_finished` for the `sha` of the last `gate.passed`, written after that gate; else it is `unreported-scenarios` (exit 1, `details` `{ scenarios }`, the numbers with no report) and writes nothing. Then it writes `try.finished` `{ sha, ok, errors, warnings }`: `errors` are the errors of the last report of each scenario, each as `scenario <number> (<text>): <error>`, followed by each `--error` (an error outside every scenario), then the errors of the log lines of no scenario: the lines of a call made before the first start (`log ERROR in <METHOD> <path>: <message>`), the lines of no call of the sidecar (`log ERROR: <message>`) and each line with `panicked at` (`panic: <line>`); `warnings` are the warnings of the last reports, each as `scenario <number> (<text>): <warning>`, then the `WARN` lines of no scenario; `ok` is true when there is no error, a warning does not make it false; one `try.finished` for a `sha`, a second call writes none and checks no report. It runs `docker compose -p tenbox-<project>-<id> down -v`, then does what `tenbox next` does and prints its output. In a try agent pod it runs no docker and starts no next step: it asks Tenport to remove the project runtime (`DELETE /runs/{name}`; the name is the first label of the host of `TENBOX_ADDRESS`) and prints `{ ok, task, runtime }`; the pod script runs `tenbox next` after the agent ends. That `tenbox next` has no git identity in the pod (a try agent run has no author), so a worker agent run takes the author of the last commit of the clone when `git var GIT_AUTHOR_IDENT` fails. It keeps the try directory, so the shell of the try agent that runs it keeps its working directory: the next Try of the task empties the directory, and `tenbox close` removes it. With no `gate.passed` it is `no-gate` (exit 1) |
| `tenbox task show` | `tenbox task show <id>`: reads the task from the tracker of the project through Tenport, `GET <TENPORT_URL>/tasks/<id>?project=<project id>`, the project id from `tenbox.yaml` of the checkout it runs in. Tenbox never reads the tracker itself. Prints `{ ok, task, title, description, url, comments }`, `description` null when the task has none and `comments` as Tenport gives them (`{ author, date, body }`, oldest first). Without `TENPORT_URL` and `TENPORT_TOKEN` it is `no-tenport`; a failed answer of Tenport is `http` (exit 1); a `tenbox.yaml` without `id` is `manifest`; another action or no id is a usage error (exit 2) |
| `tenbox pr` | `tenbox pr <id> [--ready]`: opens the PR of the task through Tenport, or updates the open one. Refuses, before any request: a task worktree with uncommitted changes (`dirty-worktree`, exit 1), and, after it reads the task state (see "Reading the task state"), no `sha` in its `gates` that is the `HEAD` of the task worktree (`no-gate`, exit 1). `tenbox done` writes `gate.passed`. Then it sends `POST <TENPORT_URL>/pull-requests` with `project`, `task`, `ready` (true with `--ready`); it sends no description. Tenport writes the description from the records of the task (`## Intent`, `## Decisions`, `## Proofs`, `## New words`, `## Try`, `## Review`), adds `## Checks`, takes the branch and base from `task.started`, and refuses with 409 a task whose branch is not on GitHub or whose fast check is not at the branch head (`http`, exit 1). A new PR is a draft unless `--ready`; `--ready` also makes an open draft ready. Prints `{ ok, task, state, pr: { number, url, draft } }`, `state` `created` (Tenport answered 201 and wrote `pr.opened`) or `updated` (200); without `TENPORT_URL` and `TENPORT_TOKEN` it is `no-tenport`; a task with no worktree is `no-worktree`, a `tenbox.yaml` without `id` is `manifest` |
| `tenbox lane open` | `tenbox lane open <lane> --goal G [--organization O]`: opens a lane, one long piece of work, in Tenport. It sends `lane.opened` `{ organization, lane, goal }` (see "Lanes"), then makes the lane dir `<TENBOX_HOME>/lanes/<organization>/<lane>`, empty. A lane id takes a-z, 0-9 and `-` (else usage, exit 2); Tenport refuses a lane id that exists in the organization (`http`, exit 1, with Tenport's reason), and then no lane dir is made. Prints `{ ok, organization, lane, goal, lane_dir }` |
| `tenbox lane start` | `tenbox lane start <lane> [--organization O]`: starts the lane session. It reads the lane; a closed lane (`closed_at` set) is `lane-closed` (exit 1, the error holds the reason of the closing) before the lane dir, a clone or a session is made. It makes the lane dir when it is missing (the lane may be opened on another computer), then makes one lane clone for each project in `projects` of the lane: `gh repo clone <repo> <lane dir>/<project name>`, `repo` as the lane gives it (`owner/name`), or `git pull --ff-only` in a lane clone that exists. Then it starts `claude --bg` in the lane dir with `--plugin-dir` the tenbox checkout, the name `lane-<lane>` and the prompt `/tenbox:lane <lane>` (the skill of `skills/lane/SKILL.md`); no `--model`, `--agent` or `--add-dir`, so the session reads the code of the lane clones in its own directory. A background session in the lane dir is kept (`exists`, no second `claude --bg`), so the same command continues a lane after a handoff; without `claude` in `PATH` the session is `unavailable`. Prints `{ ok, organization, lane, lane_dir, clones, agent }`: each clone `{ project, repo, dir, state }` with `state` `cloned` or `pulled`, `agent` `{ session, state }`. Before it starts a new lane session, it marks the lane dir (its real path) as trusted in Claude Code's `.claude.json`, as `tenbox start` does for a task worktree |
| `tenbox lane show` | `tenbox lane show <lane> [--text] [--organization O]`: reads `GET /lanes/<lane>?organization=`. Prints `{ ok, organization, lane, goal, opened_at, closed_at, close_reason, phases, decisions, handoff, projects }` (`closed_at` and `close_reason` as Tenport gives them, null while the lane is open): the phases in order, each `{ phase, name, done_when, state, evidence, skip_reason, tasks }` with `state` `planned`, `started`, `finished` or `skipped` (`skip_reason` is set only for a skipped phase) and each task `{ project, project_name, task, state, progress, after, title, url }` (`after` is the list of `{ project, task }` that the task waits for; `state` is `not_started`, `started` or `closed`; `progress` is `not_started`, `waiting`, `working`, `asking`, `pr_open`, `merged` or `closed`, which Tenport folds from the events of the task; `title` and `url` may be null) as Tenport gives them; `decisions` is the list of `{ at, text, level, phase, project, task }` as Tenport gives it, oldest first (`level` is `lane`, `phase` or `task`; a task decision comes from `decision.made` of a task of the lane); `handoff` is the last `lane.handoff_written` (`{ summary, next, traps, open_questions }`) as Tenport gives it, or null; `projects` is the list of `{ id, name, repo }` of the projects that have a task in the lane, as Tenport gives it. With `--text` it prints, instead of the JSON, the text that the lane `SessionStart` gives (see `tenbox hook session-start`), then a newline; this is the one command whose stdout is not JSON, for a person to read with no `jq`. Writes nothing |
| `tenbox lane decision` | `tenbox lane decision <lane> --text T [--phase N] [--organization O]`: sends `lane.decision_made` `{ text, phase }` (`phase` only with `--phase`, a whole number above 0) for a decision of the user about the lane or one of its phases; Tenport refuses an unknown lane or a phase that is not planned. In this command `--text` takes a value; in `tenbox lane show` it is a flag with no value (the lane command parses the flags of `decision` apart from the flags of the other actions). Prints `{ ok, organization, lane, text, phase }` (`organization` and `phase` only when given) |
| `tenbox lane close` | `tenbox lane close <lane> --reason R [--organization O]`: sends `lane.closed` `{ organization, lane, reason }`, the end of a lane. Tenport refuses it while a phase of the lane is planned or started, and the error (`http`, exit 1) holds its reason. It removes nothing on this computer: the lane dir and its clones stay, because the lane session may run in that dir. After it Tenport refuses every event of the lane, `lane.handoff_written` too, so the last handoff comes first. Prints `{ ok, organization, lane, reason }` (`organization` only when given) |
| `tenbox lane list` | `tenbox lane list [--all] [--organization O]`: reads `GET /lanes?organization=`, every lane of the organization, not only the lanes started on this computer; a lane whose `closed_at` is set is left out unless `--all`. Prints `{ ok, organization, lanes }` (`organization` only when given): each lane `{ lane, goal, opened_at, last_event_at, closed_at, close_reason, phases }` (`closed_at` and `close_reason` null while the lane is open) in Tenport's order (the newest opened first), each phase `{ phase, name, state }`; no tasks and no handoff (`tenbox lane show <lane>` gives those). Writes nothing |
| `tenbox phase` | `tenbox phase plan <lane> --name N --done-when D` asks Tenport to plan the next phase with `POST /lanes/{lane}/phases` `{ organization, name, done_when }`: Tenport gives the number and writes `lane.phase_planned`, so two clients that plan at once get two numbers; `tenbox phase start <lane> <phase>` sends `lane.phase_started`; `tenbox phase finish <lane> <phase> --evidence E` sends `lane.phase_finished` `{ phase, evidence }`; `tenbox phase skip <lane> <phase> --reason R` sends `lane.phase_skipped` `{ phase, reason }` for a phase that is not needed. Each takes `--organization O`. Tenport refuses a start of a phase that is not planned, a finish of a phase that is not started or that has a task that is not closed, a skip of a finished phase, and a plan in a closed lane (`http`, exit 1, with Tenport's reason). A phase that is not a whole number greater than 0 is a usage error (exit 2). Prints `{ ok, lane, phase, name, done_when }` for `plan` and `{ ok, lane, phase, state }` for `start`, `finish` and `skip` |
| `tenbox task new` | `tenbox task new --project P --title T --description D --lane L --phase N [--organization O]`: opens a task of a phase in one call: `POST /lanes/{lane}/tasks` with `{ organization, phase, project_name, title, description }`. Tenport checks the phase and the project by its name before it opens the task in the tracker, writes `lane.task_added` and answers `{ project, task, phase, url }`. It refuses a lane with no such phase, a finished phase, a project that is not in the organization and a project with no tracker, and the error of the command holds its reason (`http`). Prints `{ ok, task, project, lane, phase, url }`, `project` the project id |
| `tenbox task add` | `tenbox task add <id> --project P --lane L --phase N [--organization O]`: adds a task that exists to a phase of a lane in one call: `POST /lanes/{lane}/tasks` with `{ organization, phase, project_name, task }`; Tenport writes `lane.task_added` and opens nothing in the tracker. Tenport refuses it when the lane has no such phase, when the phase is finished, when the project is not in the organization or when the task is in a lane already, and the error holds its reason (`http`). Prints `{ ok, task, project, lane, phase }`, `project` the project id |
| `tenbox handoff` | `tenbox handoff --summary S --next N [--trap T]... [--question Q]...`: run in a lane dir, it sends `lane.handoff_written` `{ summary, next, traps, open_questions }` for the lane and the organization that the path of the lane dir names (empty lists without the flags). Outside a lane dir it is `not-in-lane-dir` (exit 1) before any request. Prints `{ ok, lane, handoff }` |
| `tenbox task after` | `tenbox task after <id> --project P --on <project>/<task> --lane L [--remove] [--organization O]`: sets the order of two tasks of a lane: the task `<id>` of project `P` waits for the task `--on`; `--on` without a `/` is a usage error. One call: `POST /lanes/{lane}/task-orders` with `{ organization, project_name, task, on_project_name, on_task, removed }`; Tenport writes `lane.task_after_added`, or `lane.task_after_removed` with `--remove`. Tenport refuses a project that is not in the organization, a task that is not in the lane, an order that exists already (or none to remove) and a cycle, and the error holds its reason (`http`). Prints `{ ok, task, project, lane, on_project, on_task, removed }`, the projects as ids |
| `tenbox hook session-start` | The Claude Code `SessionStart` hook. Reads the hook input as JSON on stdin (`session_id`, `source` and `cwd` are required, else usage, exit 2). When `cwd` is a lane dir, it writes nothing and reads the lane as `tenbox lane show` does, in the organization that the path of the lane dir names; its `additionalContext` is `Tenbox lane <lane>: <goal>`, then, for a closed lane, `Closed on <date>: <reason>` (`closed_at` cut to its date), then the last handoff (`Last handoff:` with its summary, next, traps and open questions, or `Last handoff: none`), then `Phases:` with one line per phase (number, name, state, done when, the evidence when it has one and `Skipped: <reason>` for a skipped phase) and its tasks: one line (`Tasks: <project name>/<task> <progress>`, then `: <title>` when the task has a title, joined by commas, or `none`), or, when a task of the phase waits for another, `Tasks:` and a tree with a line `- <project name>/<task> <progress>` for each task, a task two spaces deeper under each task it waits for (a task that waits for two tasks is under both); then, when the lane has decisions, `Decisions:` with a line `- <level>: <text>` for each, oldest last (`lane`, `phase <n>` or `task <id>` as the level, e.g. `- phase 7: the order of phases is free`); when the lane cannot be read (Tenport not set, an HTTP error), the text is one line that says why. Else, when `cwd` is not inside a task worktree (a git checkout with `.tenbox`) it prints `{}` and writes nothing. Else it writes `session.started` `{ session, source }` (`session` the `session_id`; not when the manifest has no `id`), reads the task state (see "Reading the task state"), reads the task from Tenport as `tenbox task show` does, and prints `{ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext } }`: the text starts with the title and the description of the task (when Tenport is not set, the manifest has no `id` or the read fails, one line says that the task could not be read and why, and the hook goes on), then names the task, the intent with each behaviour proved or not and the new files, the decisions, the last check, the last note, the Try record, the number of reviews with the items of the last one, and the next step. The next step follows the `step` of the task state: an open card makes it none; for `check` it is to wait for the check run of `sha`, for `try` to wait for the Try of `sha`, for `pr-worker` to open the PR with `tenbox pr`, for `none` nothing; for `worker` it is to fix the failed full check first, with its `summary` and `output` (`failed_full_check`), else, for a red Try run, its errors and the two ways to go on (fix the code and pass the gate again, or fix the scenarios with `tenbox try write` and run `tenbox next`), or the cause of the runtime failure (`try_failure`), else the first of the `gaps`: the intent, a proof for the first of the `unproved` behaviours, a commit, the fast checks, the review, Try, a note; with no gap it is `tenbox done` |
| `tenbox hook session-end` | The Claude Code `SessionEnd` hook. Reads the hook input as JSON on stdin (`session_id`, `reason` and `cwd` are required). When `cwd` is not inside a task worktree, the manifest has no `id`, or the input or the write fails, it prints `{}`, writes nothing and exits 0: it never fails the session. When `cwd` is a lane dir, it writes the handoff of Tenbox described under the lane dir, when the session left events with no handoff, and prints `{}`. Else it writes `session.stopped` `{ session, reason }` (`session` the `session_id`, `reason` the `reason` of the input) and prints `{}`. Live check, claude 2.1.337, `--bg` with haiku: a session that has answered its prompt stays idle and does not end, so no `SessionEnd` fires (none in 120 seconds); `claude stop <id>` fires `SessionEnd` with `reason` `other`. Nothing was built around that |
| `tenbox hook subagent-stop` | The Claude Code `SubagentStop` hook of the subagent `tenbox:reviewer`. Reads the hook input as JSON on stdin (`cwd` is required, else usage, exit 2). The task worktree is the one that the prompt of the reviewer names with its full path, when it names exactly one that exists; else the one of `cwd`. When `agent_type` is not `tenbox:reviewer`, when there is no task worktree, or when the manifest has no `id`, it writes nothing. Else it writes `review.finished` `{ message, sha, agent }` (`message` the reviewer's report as it is, `sha` the `HEAD` of the task worktree, `agent` the `agent_id` of the input); Tenport reads the last ```` ```json ```` block of the message. The report is read from the transcript at `agent_transcript_path`: the `message` of the last `SubagentHandback` call, else the last text of the reviewer; `last_assistant_message` only when the transcript cannot be read or holds no such text. A reviewer that runs in the background hands its report back with `SubagentHandback`, and the hook can run twice for one reviewer, so the task state of Tenport keeps one review per `agent`. When there is no such block, or it is not JSON of that shape, Tenport keeps empty lists and the whole report as `text`, so the review still counts for the gate. Prints `{}` |
| `tenbox hook stop` | The Claude Code `Stop` hook. Reads the hook input as JSON on stdin (`session_id` and `cwd` are required; `background_tasks` is the list of tasks in flight). It goes on with the chain when the worker that passed the gate ends its turn, and does nothing, printing `{}`, unless all of these hold: `background_tasks` is empty (else the session is only paused); `cwd` is inside a task worktree (the try agent's directory is not: `tenbox try done` runs `tenbox next` itself); the last `gate.passed` of the task is later than the `session.started` of this `session_id`; and the step is `worker`, `pr-worker` or `try` (for `check` the check run runs `tenbox next` itself at its end). Then it does what `tenbox next` does, but it does not count its own session as running, because that session is still busy while the hook runs; another running session still gives `exists`. So whichever ends later, the check run or the worker's turn, goes on with the chain. It never fails the turn: an error goes to stderr, it prints `{}` and exits 0 |
| `tenbox hook pre-tool-use` | The Claude Code `PreToolUse` hook of the `Bash` tool. Reads the hook input as JSON on stdin (`cwd` and `tool_input.command`). When `cwd` is inside a task worktree and the command line runs `git stash` (also after `&&`, `||`, `;` or `|`, and with options such as `-C <dir>` before `stash`), it prints `{ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason } }`: the reason says that every worktree shares one stash stack, and to save a change with `git add -A && git diff --cached > <file>`, undo it with `git apply -R --index <file>` and put it back with `git apply --index <file>`, which also covers new files. Text in quotes does not count, so `grep "git stash" file` and `echo git stash` are allowed. Else, and on any error of its own, it prints `{}` and exits 0, so the tool call goes on |
| `tenbox check-run` | `tenbox check-run <id> --sha <sha>`: the full tier on a clean clone of `<sha>`. It clones the project (`git clone` of the main checkout, `git checkout --detach <sha>`) into a new temporary directory, so no untracked file and no `node_modules` of the task worktree is there, runs the manifest `setup` there, runs the checks of the `full` tier there with the same runner as `tenbox check` (600 seconds per check; first it starts the backing services of `compose.yaml` and, also after a failure, it stops them: see "What a project needs"), writes `check.finished` `{ sha, tier: "full", checks }` as `tenbox check` does (Tenport writes `output` into a red one: the last 200 lines of each failed check under a line `check <name>: exit <code>`, at most 32 KB in all; the task state keeps it in the last check and the context of the next worker shows it after the summary), removes the clone, and then does what `tenbox next` does on this computer; it prints the output of `tenbox next`. For a task on the cluster it starts no next step: Tenport does. When Tenport judged the checks green and the task state (see "Reading the task state", without a head) has a Try record with `scenarios`, it first runs `docker build -t <project>:<sha> .` in the clone (the image `<project>:<sha>`, `<project>` the project name in lower case); with no scenarios, with "no Try", or when no service of `compose.yaml` has `build:`, no image is built. A failure of the clone, of the setup, of the backing services (`docker`, or `compose-unsupported`) or of the build after the green `check.finished` (`docker`, with the last lines of its output; a build that prints nothing for 10 minutes is stopped, and the reason starts with `printed nothing for 10 minutes, its silence limit`; a build that passes its limit of 45 minutes is stopped, and the reason starts with `stopped after 45 minutes, its time limit`) writes a red `check.finished` `{ ok: false, summary }` with the reason in `summary`; after a failed build it is the second `check.finished` of the sha, and the last one counts. `tenbox done` and `tenbox next` start it for the step `check`, as a background process of `tenbox` itself that outlives the command, with its output in `check-run-<sha>.log` in the task dir. Errors as `tenbox check` |
| `tenbox done` | `tenbox done <id>`: the gate. It runs `git push origin <branch>` (the task branch of `names.branch`; a failed push is `git`, exit 1, and asks nothing of Tenport), then asks Tenport to pass the gate: `POST <TENPORT_URL>/tasks/<id>/gate?project=<project id>` with `{ head, clean, full_checks }` (`head` the `HEAD` of the task worktree, `clean` whether it has no uncommitted change, `full_checks` whether the manifest with its local layers has a `full` check). Tenport decides: when a gap that is not a warning is open, it answers 409 `gate-refused` and writes nothing, and `tenbox done` fails with `gate-refused` (exit 1), the text of Tenport (for example `the gate refuses T-1: missing proof ("a cancel sends no mail"), try`) and `details` `{ missing }`. Else Tenport writes `gate.passed` `{ sha }` and answers the task state with the new gate in it and its `warnings` (`intent`, `note`): each warning is one stderr line, `tenbox done: warning: missing intent, note`. Then it does what `tenbox next` does with that task state on this computer and prints the output of `tenbox next`; for a task on the cluster it starts no run (`agent.state` `skipped`). A task with no worktree is `no-worktree`, a `tenbox.yaml` without `id` is `manifest` |
| `tenbox status` | `tenbox status <id>`: where the task stands. Reads the events of the task, the task state (see "Reading the task state") and the task text as the `SessionStart` hook does, and writes nothing. Prints `{ ok, task, step, missing, card, context, events }`: `events` are the events of the task as Tenport gives them (the reviewer reads the base, the intent, the proofs and the decisions there), `step` is the `step` of the task state (`worker`, `check`, `try`, `pr-worker` or `none`) without starting a session, `missing` its `gaps` (warnings too), `card` its open decision card `{ card, question, options }` or `null`, `context` the text that `tenbox hook session-start` gives as `additionalContext`, with a line `Running sessions` (the sessions that started and did not stop; an idle background session never stops, so it can be listed). Errors as `tenbox record` |
| `tenbox ask` | `tenbox ask <id> --question Q [--option O]… [--timeout <seconds>]`: asks the user a decision card. Writes `card.opened` `{ question, options }` (the card is the `id` of that event; `options` empty without `--option`), then follows the events of the task (`GET <TENPORT_URL>/tasks/{task}/events?follow=true`, a `text/event-stream`) until a `card.answered` with that `card` comes, and prints `{ ok, task, card, answer }`. `--timeout` is the seconds to wait (default 1800). When Tenport ends the stream before that, or the stream breaks, or Tenport answers 502 or 503 while it starts, ask follows it again with `after` the position of the last event it read, after a pause of 500 ms when the last stream gave no event, until the timeout. With no answer in time it writes `card.expired` `{ card, seconds }` and fails with `card-unanswered` (exit 1). An expired card stays the open card on purpose: `tenbox status` still shows it and `tenbox answer` still answers it; the worker that asked has stopped and reads the answer only when it runs again (for example when `tenbox answer` starts a session). A missing or blank `--question`, a blank `--option` or a timeout that is not a whole number greater than 0 is a usage error (exit 2). Other errors as `tenbox record` |
| `tenbox answer` | `tenbox answer <id> --text A`: answers the open card of the task, the `card` of the task state (see "Reading the task state"): the last `card.opened` with no `card.answered`. Writes `card.answered` `{ card, answer }` and prints `{ ok, task, card, agent: { session, state } }`. An expired card (`card.expired`) is still open, so it can be answered; the next worker finds the answer in its context as an answered card (`Answered card <card>: <question> Answer: <answer>`). With no open card it fails with `no-card` (exit 1) and writes nothing. It then does what `tenbox next` does for the new fold (a worker, the check run, the Try or the PR worker), and starts nothing when `claude agents` lists a busy session for the task worktree or its try dir (an idle `--bg` session never writes `session.stopped`, so the fold cannot tell; an idle session does not count, because it ended its turn and never reads the answer): `state` is `started`, `exists` (a session is busy, for example one that waits in `tenbox ask`), `skipped` (the step is `none` or `check`) or `unavailable`. A task on the cluster (its `task.started` has `runs_on: "cluster"`) needs no task worktree: it reads the task state as `tenbox next` does, answers its `card` and writes `card.answered`; it starts no run, Tenport starts the next step (`agent.state` is `skipped`). A missing or blank `--text` is a usage error (exit 2). Other errors as `tenbox record` |
| `tenbox next` | `tenbox next <id>`: reads the task state (see "Reading the task state") and starts its `step`. Tenport decides the step: `worker` before any `gate.passed`, `check` after a `gate.passed` with no `full` check for its `sha`, `worker` after a red one, `try` after a green one when the Try has scenarios and is due, `worker` after a first red Try run or a runtime failure at the gate, `pr-worker` when nothing else is due, `none` after a later `pr.opened` or while a card is open; with no `full` check in the manifest there is no `check` step. For `check` it starts `tenbox check-run <id> --sha <sha>` in the background (see `tenbox check-run`) and starts no session. For `try` it starts the project runtime and then the try agent (see "Try" below). For `worker` and `pr-worker` it starts a new background session in the task worktree with the same command line as `tenbox start` (`/tenbox:tenbox <id>`). One agent per task: for `worker`, `pr-worker` and `try` it starts nothing, not even the project runtime, when `claude agents` lists a running background session in the task worktree (a worker) or in the try directory (the try agent); a session runs when its `status` is `busy` or `waiting`, and a session with status `idle` or with no `status` does not run, whatever its `state` says (a worker that ended its turn is `idle` and keeps `state: working`); `state` is then `exists`, as for `tenbox answer`. `tenbox try done` and `tenbox done` do not look, because the agent that runs them is the listed one. Prints `{ ok, task, step, agent: { session, state }, run? }`, `state` `started`, `exists`, `unavailable` without `claude` in `PATH`, or `skipped` for `none` and `check`. A task on the cluster (its `task.started` has `runs_on: "cluster"`) leaves the step to Tenport, which starts each step run itself when it stores the event that ends a step: `tenbox next <id>`, for such a task (with or without a task worktree), starts nothing itself; it asks `POST <TENPORT_URL>/tasks/{task}/next?project=<project id>` (no body, for a person when a chain stopped) and prints what Tenport answers, `{ ok, task, step, run }`, where `step` is `worker`, `check`, `try` or `pr-worker` and `run` the name of the run Tenport started, or both are `null` when it starts nothing; a `409` (`machine-busy`: a Job of the task still runs; `conflict`: Tenport cannot start the run) is the error of the command. `tenbox done`, `tenbox check-run`, `tenbox answer` and `tenbox try done` of a cluster task start no run. Errors as `tenbox record` |
| `tenbox report` | For a bug or a missing piece of Tenbox or Tenyard, found while working in any project: `tenbox report --title … --why … --what … --done … --evidence … [--label L]… [--repo tenbox\|tenyard]`, or the same draft as one `--json '{ title, why, what, done, evidence, labels }'`, which wins over the flags. `--evidence` holds what shows the bug: the command, the output and the steps to see it again. A `--json` that is not a JSON object is a usage error (exit 2) before any request, as is a `--repo` other than `tenbox` (the default) or `tenyard`. Tenbox does not check the draft: Tenport answers 400 for a missing or blank section or a blank label, and the error holds its reason (`http`). It sends `POST <TENPORT_URL>/reports` with the draft (`labels` empty without `--label`), `repository`, `task` (the folder name of the task worktree the command runs in, a checkout with `.tenbox`; else null), `project` (the project id of `tenbox.yaml` of the checkout it runs in; else null), `tenbox_sha` (the full `HEAD` sha of the tenbox checkout that runs) and `from_agent` (true when `CLAUDECODE` is set, inside a Claude Code session). The report waits in Tenport, in state `new`, until a person opens it as a GitHub issue or dismisses it; Tenport sends nothing to GitHub before that, gives the issue the label `bug` when no label names a kind, and keeps the project id out of the issue. The text names nothing of the project it was seen in (repo, owner, project id, tracker ids, people, customers) and says "a client project" instead. Prints `{ ok, report, state }`, `report` the report id (`r-…`); without `TENPORT_URL` and `TENPORT_TOKEN` it is `no-tenport` before any request |

The base is the manifest `base`, `main` by default; `--base` overrides it for `start`. Task ids are letters, digits, `_` and `-`.

**Flaky.** A check fails when its command exits with a code other than 0. A failed check runs
once more, and the second run decides: when it passes, the check is flaky and does not
fail; when it fails again, the check fails. Tenbox runs the rerun and sends both exit codes; Tenport decides. A check that passes the first time runs once.
The check log holds both outputs. The CI workflow runs `bun test` itself, not `tenbox check`, so
it has no rerun.

| Variable | Does |
|---|---|
| `TENBOX_HOME` | Where task dirs and lane dirs are kept; default `~/.tenbox` |
| `TENBOX_WT_ROOT` | The worktree root; default `~/wt` |
| `CLAUDE_CONFIG_DIR` | Claude Code's directory, where `tenbox agent login` reads `.credentials.json`; default `~/.claude` |
| `TENBOX_DEBUG` | `1` logs spawned commands and prints stacks |
| `TENPORT_URL` | The Tenport server: the Tenport events, the tasks, the lanes, the agents, the reports and the PRs; with `TENPORT_TOKEN` only |
| `TENPORT_TOKEN` | The `tbx_` token of your Tenport login, sent as `Authorization: Bearer` |

**Tenport busy.** Every Tenport request (the events, the tasks, the agents, the reports, the PRs) is sent once,
except when Tenport answers 503 or 429 with a `Retry-After` of whole seconds, as when GitHub
limits Tenport or when the user sends more requests than Tenport allows. Then, when `Retry-After` is 300 seconds or less, Tenbox waits that long and sends the
request again, at most three times more. When `Retry-After` is longer, or the third try more
gets the same answer, the request fails with `tenport-busy`: `Tenport is busy; try
again after N seconds`, N from the last `Retry-After`. A command fails with it (exit 1).
A 503 or a 429 without such a header, and any other failed answer, fails at once (`http`).

## The plugin

The repo root is a Claude Code plugin named `tenbox`: `.claude-plugin/plugin.json` (the name, no
version), `.claude-plugin/marketplace.json` (a marketplace with this one plugin), `agents/`,
`skills/` and `hooks/hooks.json`. Its names are namespaced: the skills `/tenbox:tenbox`, `/tenbox:lane` and `/tenbox:handoff`, the agents
`tenbox:worker`, `tenbox:reviewer` and `tenbox:try`. `tenbox start`, `tenbox next` and `tenbox lane start` load it in place with
`--plugin-dir <tenbox checkout>`, the checkout of the tenbox that runs, so a session uses the
plugin of the same commit as the CLI. No tenbox command installs it.

`hooks/hooks.json` has five hooks, and each only calls `tenbox hook <name>`: `SessionStart` runs
`tenbox hook session-start`, `SessionEnd` runs `tenbox hook session-end`, `SubagentStop` with the matcher `tenbox:reviewer` runs
`tenbox hook subagent-stop`, `Stop` runs `tenbox hook stop`, and `PreToolUse` with the matcher `Bash` runs `tenbox hook pre-tool-use`. They run `tenbox` from `PATH`. A `--bg` session passes its
environment, `TENPORT_URL` and `TENPORT_TOKEN` too, to its hooks.

## Roles: `agents/`

`worker.md` is the worker agent: the main session of a task (`--agent tenbox:worker`), with the
rules to prove first, the general rules and the code shape. It sets no model (`start` passes
`--model`) and no `permissionMode` (plugin agents ignore it; `start` passes
`--permission-mode auto`). It also tells the worker to end each piece of work with what it did, in plain words, as to a new teammate: what, why, and one example only when it helps. `reviewer.md` is the reviewer, a subagent with no edit tools:
it reads the events and the diff of the task, writes items only for lines of the diff and ends
its last message with one JSON block `{ items, new_words, findings }`;
`tenbox hook subagent-stop` sends that message as it is in `review.finished`, and Tenport reads the block.

The worker and the skill say which new names need `tenbox ask` first: a name in the product
code that others read or call (a type, a public or crate-wide function, a file or module, a
constant, a field, an event type, a config key, a CLI flag, a CI job, a section title of a doc).
A name the task names as decided stays as it is. A local variable, a closure, a private helper
inside one function's file and a name only in test code need no ask. Every new name goes into
the PR as a new word. A type or a name of one concept is never given to another concept to avoid
a new name, and a behaviour the worker knows is wrong is never left as an open note: the worker
asks, also when the task says that no new name is added.

## The lane skills: `skills/lane/` and `skills/handoff/`

`tenbox lane start` starts the lane session with the prompt `/tenbox:lane <lane>`, the skill of
`skills/lane/SKILL.md`. It tells the session to read the lane from the `SessionStart` context
(or `tenbox lane show`), the handoff first, to run `tenbox lane list` when the user asks which lanes there are, to ask the user whether to close the lane when every phase is finished or skipped (the last handoff first, then `tenbox lane close`), to write each decision of the user at once with `tenbox lane decision` (`tenbox record decision` in a task worktree) and to read the decisions before it asks the user again, and to tell the user in plain words where the lane
stands: the started phase, its closed and open tasks, the next step of the handoff and its open
questions. Then the session works on the started phase: it splits new work into phases and
tasks (`tenbox phase plan`, `tenbox task new`, `tenbox task add`), never into a Markdown plan, asks the user who
builds each task (a worker session with `tenbox start <id>` in the lane clone of its project,
or the user), and finishes a phase with its evidence when every task is closed, and skips a phase that is not needed with its reason (`tenbox phase skip`). It reads code in
the lane clones and never changes them. It ends each piece of work with what it did, in plain
words, as to a new teammate, and runs `/tenbox:handoff` before the context is full. Its
`allowed-tools` let `tenbox help *`, `tenbox lane show *`, `tenbox lane list *`, `tenbox lane decision *`, `tenbox lane close *` and `tenbox handoff *` run without a permission rule.

`skills/handoff/SKILL.md`, `/tenbox:handoff`, hands the lane over: the session ends the small
step it is in (never a half edit), writes the summary, the next step, the traps and the open
questions in plain words, runs `tenbox handoff` in the lane dir, and tells the user what it did
and the command that continues, `tenbox lane start <lane>`, after this session ends. Its
`allowed-tools` let `tenbox handoff *` run without a permission rule.

## The skill: `skills/tenbox/`

`tenbox start` and `tenbox next` start the task's session with the prompt `/tenbox:tenbox <id>`,
the skill of `skills/tenbox/SKILL.md`. When it loads, it runs `tenbox help` for the commands of
the installed tenbox; its `allowed-tools` let `tenbox help *` run without a permission rule. It
tells the worker agent that the task is in the `SessionStart` context, to read it again with
`tenbox task show <id>`, and never to read the tracker with `gh`. It
gives the worker agent the order of the work: the intent, code and a proof per behaviour,
decisions, the fast checks, the Try record (scenarios when the task changes behaviour that the running project shows over HTTP, else "no Try" with a reason), at most two reviews by `tenbox:reviewer` (the second only on the
fix commits; the worker writes the Try record again when a review item changes it), a note, and `tenbox done`; after `tenbox done` passes, the worker
agent stops, as `tenbox done` has started the check run (with no full check in the manifest, the
session that opens the PR). When the full check is green, the check run starts the session that
opens the PR; when it is red, it starts a new worker, told by the hook to fix the failed full check
first. That session,
told by the hook that the next step is to open the PR, runs `tenbox pr <id>` and stops. The skill's lines
on `tenbox report` say that the session reports only after the person says yes, writes real
evidence, and never opens or dismisses a report in Tenport.

Every project runs the tenbox of the main checkout of the Tenbox repo (`bun link`). So the main
checkout stays on one branch, `main`, and work happens only in task worktrees: half-done code
there never reaches another project. A merge plus `git pull` in the main checkout is the
release; the commit is the version.

## Try

Try finds the errors that only the running project shows. The worker writes scenarios with
`tenbox try write <id> --scenario S...`. After `tenbox done`, the check run builds the image
`<project>:<sha>` (see `tenbox check-run`). When the full check is green and the scenarios
exist, the step is `try` and `tenbox next` (also at the end of the check run) does two things:

1. It starts the project runtime: `docker compose -p tenbox-<project>-<id> -f <task dir>/try-compose-<sha>.json up -d --wait`.
   The file is the `compose.yaml` of the `sha` (`git show <sha>:compose.yaml`) with the image
   `<project>:<sha>` in place of each `build`, so Compose does not build again. `compose.yaml` may
   have only the top-level key `services`, and in a service only the keys `image`, `build`,
   `environment`, `ports`, `healthcheck` and `depends_on` (`ports` as strings or numbers); a service
   with `build:` must publish a host port. Anything else, or a missing `compose.yaml`, is
   `compose-unsupported`, and a failed `docker` is `docker`.
   The file also has the try sidecar (see "The try sidecar"), and the service with `build:` that
   publishes the address publishes it through the sidecar. With `try.service` in the manifest
   (the name of a compose service), that service is the running project in place of the first
   service with `build:`: it keeps its `image` as it is, it must publish a host port, and the check run does not
   start it as a backing service; a name that is not a service is `compose-unsupported`.
   With `try.runtime: none` in the manifest (a project with no service to start, such as a
   manifest or CLI project), `tenbox next` starts no runtime: no `compose.yaml` is read, no
   `docker compose` runs, there is no try sidecar and the check run builds no image. `tenbox try
   show` prints `address` and `sidecar` as `null`; `tenbox try scenario` and `tenbox try done` write
   their events with no sidecar records, so a scenario with no record of its own is not
   `scenario-without-records`; `tenbox try logs` prints no lines. The try agent runs read-only
   commands of its own in the try directory against the task worktree, which the prompt names
   in place of an address.
2. It starts the try agent with `claude --bg`, in the empty directory
   `<TENBOX_HOME>/try/<project id>-<id>` (`~/.tenbox/try/`; a second `tenbox next` reuses it), with the agent `tenbox:try`, the session name `<session name>-try`, and a
   prompt with the task id and the address. Claude Code trusts the children of a trusted directory, so
   the Tenbox home must be trusted once: run `claude` in `~/.tenbox` and accept the prompt.

When the runtime or the try agent cannot start (`compose-unsupported`, `docker`, `claude` or a
missing `docker`), `tenbox next` writes `runtime.failed { sha, reason }` (`sha` of the last
`gate.passed`, `reason` the error text), runs `docker compose -p tenbox-<project>-<id> down -v` (a
failed `down` is one stderr line), and then does what `tenbox next` does: the step is `worker`.
A `runtime.failed` is not a Try run. The session-start context of that worker names the reason
and says: fix it when the cause is in the project (for example `compose.yaml`), else ask with
`tenbox ask` (for example Docker is not running). The check run, which calls `tenbox next` at its
end, takes the same way.

The try agent (`agents/try.md`, tools: Bash) runs `tenbox try show <id>`, reads the Try guide
of the project (`guide`, from `docs/try.md`) when there is one, reads `<address>/openapi.json`, follows the scenarios one at a time with HTTP calls (`curl` and the tools it likes, to the
address), checks for each scenario
the answers, the database (`POST <sidecar>/db`, when the manifest has `try.database`), the logs
(`tenbox try logs`: an `ERROR` or an unexpected `WARN` line is an error) and the Try paths of the
project when its API has them, never reads the code,
reports each scenario with `tenbox try scenario <id> <number> [--error E]...` and ends with `tenbox try done <id>`, which runs `docker compose down -v`. The step after
`try.finished` of a green run is `pr-worker`. After a first red run it is `worker`: the context of
the session shows each Try run with its errors and the next step names two ways: fix the code
(a commit, then `tenbox done`, and the new sha gets a check run and a second Try) or fix the
scenarios (`tenbox try write`, then `tenbox next` runs a new Try on the same sha: Tenport answers
the step `try` after a `try.written` that follows the last `try.finished`, and `tenbox try done`
writes a new `try.finished` while the step is `try`). A Try run and a `runtime.failed` count for the
step only when they came after the last `gate.passed` (event order), not when they only have its
sha: a worker that passes the gate again at the same sha, after a red Try run or a
`runtime.failed`, gets the step `try` again (the full check of that sha still counts, so no new
check run), and `tenbox try done` then writes a new `try.finished`. At most two Try runs happen: after a second red
run the step is `pr-worker`. The PR's `## Try` shows the scenarios and the last Try run (green,
or its errors), and its `warnings`. `tenbox status` and the session-start context list the Try runs with their errors
and each `runtime.failed` with its reason.

### The try sidecar

The try sidecar (`ghcr.io/enojen/tenport-try-sidecar`, from the Tenport repo; pinned by tag and
digest in `TRY_SIDECAR` of `domain/compose.ts`) stands next to the project and knows nothing of it.
The try compose adds it as the service `try-sidecar` with `network_mode: "service:<service>"`, so
it shares the network of the service with `build:` that publishes the address. That service no
longer publishes its own port: the address's host port goes to the sidecar's proxy port `7700`,
which passes every path on to the container port, and `127.0.0.1::7701` publishes the sidecar's
own paths on a port that Docker picks. Its other published ports stay. With `try.database` in the
manifest, the named volume `try-database` holds the folder of the database in its service and is
mounted read only in the sidecar at the same path; `docker compose down -v` removes it with the
runtime.

The sidecar records each call through the proxy and each `POST /db` query (on a new copy of the
database with its `-wal` and `-shm` files), and `GET /records` gives them in order, each with
`started_at` and `duration_ms`.

### Try records

Tenbox does not trust the try agent's own report alone: it records each step of the agent as an
event of the task, so the report can be checked against what the agent did. `tenbox try scenario`
first takes the records of the try sidecar and writes each new one, a call as `try.call_made`
`{ sha, method, path, body, status, answer, started_at, duration_ms, scenario, request_id?, logs? }`
and a query as `try.db_queried` `{ sha, sql, rows, error?, started_at, duration_ms, scenario }`;
`tenbox try done` writes the ones left before `try.finished`. The sidecar gives each call the
header `x-request-id` and records it as `request_id`; Tenbox then reads the project's log once and
gives each call the lines whose `span.request_id` is its own (`logs`). A sidecar that gives no
`request_id` gives a call neither field. `tenbox try done` also writes the whole log of the
project as `try.logs_read` with `since` and `scenario` null, before `try.finished`. A record is new when no `try.call_made` or `try.db_queried`
since the last `gate.passed` has its `started_at` (`tryRecordTimesSinceGate`), so a restarted
runtime loses nothing. A sidecar that gives no records is `try-records` (exit 1), and the report
is not written. `tenbox try logs` writes `try.logs_read`. Each record has the `sha` of the last
`gate.passed` and keeps at most 50 rows or lines (the first ones) and 64 KiB: a record that was
cut has `truncated: true`, and a cut answer is kept as text. The `scenario` of a record ties it
to its scenario: the scenario of the last `tenbox try scenario --start` when the call, the query
or the log read started, null before the first start. The records go to Tenport like every Tenport event.

## Task files: `.tenbox/`

The files live in the task dir `~/.tenbox/<project id>/<id>/`, in the project home. The task worktree has `.tenbox`, a
symlink to it, excluded from git (pattern `.tenbox`, no slash, so it matches a link):

```
.tenbox/
├ override.yaml     optional, written by hand: the last manifest layer
├ checks/<name>.log the output of each check; both outputs when the check ran twice
├ try-compose-<sha>.json the compose.yaml of one gate with the image in place of `build`, as `docker compose up` read it
└ check-run-<sha>.log the output of the background `tenbox check-run` of one gate
```

The project home `~/.tenbox/<project id>/` holds the task dirs. `tenbox close` keeps the task dir and removes the worktree, so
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
names: { branch: "feat/{id}", session: "tenbox-{id}" }   # optional; these are the defaults; session is the claude -n name; an unknown key such as the old tmux is an error
try:                             # optional: what the try agent may read
  database: { service: api, path: /data/app.db }   # the compose.yaml service and the absolute path of its SQLite file, for the try sidecar's POST /db
  code: ["crates/*/src/**", "Cargo.toml"]   # optional: globs of the files the running project is built from; with them, tenbox try write --none is refused (try-needed) when the task changes one
```

**Tenport events.** Tenbox writes these events of a task, each `{ id, at, type, project, task,
... }`, `id` a UUID v7, `at` the time, `project` the project id of `tenbox.yaml`:
`task.started` from `tenbox start`, with `branch` and `base`, the `title` and `url` of the task as `GET /tasks/{task}` gives them (a field with no value is left out; Tenport writes them only into a new task row, so a second `task.started` of a task that has a row does not change its title), and `runs_on` `cluster` for `tenbox start --cluster` (a task with no `runs_on` runs on the user's computer, as `local`); `check.finished` from `tenbox
check`, with `sha` (the full `HEAD` of the task worktree), `tier` (`fast` or `full`) and `checks`, the raw outcomes, from which Tenport writes `ok`, `summary` and `output` (a failure of `tenbox check-run` before or after the checks sends `ok: false` and `summary` itself); `task.closed` from `tenbox close`, as its
last step; `session.started` from `tenbox hook session-start`; `session.stopped` `{ session, reason }` from `tenbox hook session-end`; `review.finished` `{ message, sha, agent? }` from `tenbox hook subagent-stop`, from which Tenport writes `items`, `new_words`, `findings` and `text`; `intent.written`,
`decision.made` and `note.added` from `tenbox record`; `proof.recorded` from `tenbox proof`;
`try.written` `{ scenarios }` or `{ none, reason }` from `tenbox try write`; `try.finished` `{ sha, ok, errors }` from `tenbox try done`; the Try records `try.call_made` `{ sha, method, path, body, status, answer, started_at, duration_ms, scenario, request_id?, logs? }` and `try.db_queried` `{ sha, sql, rows, error?, started_at, duration_ms, scenario }` from `tenbox try scenario` and `tenbox try done` (the records of the try sidecar) and `try.logs_read` `{ sha, since, lines, scenario }` from `tenbox try logs`, and `try.scenario_finished` `{ sha, scenario, text, ok, errors }` from `tenbox try scenario`; `runtime.failed` `{ sha, reason }` from `tenbox next`; `card.opened` `{ question, options }` from `tenbox ask` and `card.answered` `{ card, answer }` from `tenbox answer`; and `card.expired` `{ card, seconds }` from `tenbox ask`. Tenport writes `gate.passed` `{ sha }` when `tenbox done` asks it to pass the gate. When the task has a task worktree on this computer (of the same project id), each event also carries `head`, the `HEAD` of that worktree, and `clean`, whether it has no uncommitted change; Tenport keeps the last pair of the task and uses it when a state is asked without a head (see "Reading the task state"). Without such a worktree, as for a card of a cluster task answered from the user's computer, the event has neither. A check, a close or a session start without a project id
writes nothing. Tenbox keeps no copy of an event: each event goes at once to
`POST <TENPORT_URL>/events` as a JSON array of one event, and the command fails when Tenport does
not take it (no answer, or any answer but 2xx, such as a 409 when the event does not fit the state
of the task). Without `TENPORT_URL` and `TENPORT_TOKEN` the command is `no-tenport`.

**Reading the events of a task.** The events of a task are the events of Tenport,
`GET <TENPORT_URL>/tasks/<id>/events?project=<project id>`, read in pages of 100 by `after`, in
Tenport's order. An event of a known type with a wrong shape is left out; an event of a type
this tenbox does not know is kept. When Tenport does not answer or fails, the command fails. No command folds the events itself: the commands that need what the events say read the task state. An open card makes the next step `none`. Tenport writes `pr.opened`.

**Reading the task state.** Tenport folds the events of a task and decides its next step:
`GET <TENPORT_URL>/tasks/<id>/state?project=<project id>&head=<HEAD>&clean=<true|false>&full_checks=<true|false>`,
with the `HEAD` of the task worktree, whether it has no uncommitted change, and whether the manifest
with its local layers has a `full` check. The answer is `{ step, sha, gaps, unproved, card,
failed_full_check, try_failure, waits_for, state }`: the next step and the `sha` of the last `gate.passed` for
`check`, `try` and `pr-worker`; the gaps of the gate at `HEAD` in the order of the work; the
behaviours of the intent without a proof; the open card; the red full check and the Try failure at
the last gate (only while the task worktree is clean at that `sha`); `waits_for`, the first open task that the task waits for (`{ project, project_name, task }`) or null, which `tenbox start` reads; and the fold itself, its fields
in snake_case (`last_check`, `try_runs`, `running_sessions` ...). `tenbox status`, `tenbox next`,
`tenbox done` and `tenbox hook session-start` read it. `tenbox next` and `tenbox answer` of a cluster task without a task worktree ask it without `head` and `clean`: Tenport then takes them from the last event that has them, and with none the gaps miss the fast check and the review and there is no red full check or Try failure. Tenbox reads a step or a gap that it does not know and a state without the Try fields
(`try_record`, `try_runs`, `try_runs_since_gate`, `scenario_reports_since_gate`,
`try_record_times_since_gate`, `recorded_scenarios_since_gate`, `runtime_failures`) or without
`try_failure`: a missing list is empty and a missing value is null. For an unknown step, `tenbox next`,
`tenbox answer` and `tenbox done` start nothing and fail with `unknown-step` (`details` `{ step }`): this Tenbox
does not know the step, update Tenbox; the `SessionStart` context says the same as its next step.
An unknown gap, in `gaps`, `missing` or `warnings`, shows as its own text. Tenbox keeps none of these rules and only
writes the text of the `SessionStart` context from the answer. When Tenport does not answer or
fails, the command fails.

Tenbox knows no tracker: it reads no task from one and sets no status. The task id is all
it knows of a task. A `tracker:` key left in a `tenbox.yaml` is dropped like any unknown key.

Layers, later ones win: `tenbox.yaml` (task worktree, else main checkout), then
`tenbox.local.yaml` in the main checkout, then in the task worktree, then
`.tenbox/override.yaml`. `id` counts only in `tenbox.yaml`: in another layer it is an error
(`manifest`). An unknown top-level key is ignored, with one line on stderr: `<file>: unknown key <key> is ignored`, once per file and command.

## What a project needs

The full tier may need a database or another service. The services of `compose.yaml` that have
`image:` and no `build:` are the backing services. `tenbox check-run` starts only them before the
full tier, with `docker compose -p tenbox-check-<project>-<id> -f <clone>/compose.yaml up -d --wait
<services>` (also the services they `depends_on`), and runs `docker compose -p
tenbox-check-<project>-<id> down -v` after the full tier, also after a failed check or a failed
start (a failed `down` is one stderr line). The service with `build:` (the project itself) does not
start for the check run. A check reaches each backing service at `localhost:<port>`, so a
backing service that publishes a port publishes the same number on both sides (`"5432:5432"`);
another host port is `compose-unsupported`, and its message names the service. Tenbox adds no
environment: the check command sets what the tests read, for example `DATABASE_URL=postgres://postgres:demo@localhost:5432/postgres bun test tests`.
A clone with no `compose.yaml`, or with no service that has `image:`, starts nothing. The
cluster check run of Tenport runs the backing services as containers of its pod, at the same
address, so one `tenbox.yaml` works in both places.

## Lanes

A lane is one long piece of work: its goal, its phases in order, the tasks of each phase and
its handoffs. It lives in Tenport; Tenbox keeps no lane data, only the lane dir
`<TENBOX_HOME>/lanes/<organization>/<lane>`, the directory of the lane that `tenbox lane open` makes,
`tenbox handoff` reads its lane from and `tenbox lane start` fills with the lane clones, one
clone of the repo of each project of the lane (its `projects`), and starts the lane session in. A lane session starts no task chain: the lane dir and the lane clones are not task worktrees (a lane clone has no `.tenbox`), so the `Stop` hook writes no event and starts no step there, and the `SessionEnd` hook starts no step. In a lane dir (not in a lane clone) `SessionEnd` reads the lane events and writes nothing when a `lane.closed` is among them (Tenport refuses every event of a closed lane); else, when a `lane.phase_planned`, `lane.phase_started`, `lane.phase_finished`, `lane.phase_skipped` or `lane.task_added` came after the last `lane.handoff_written` (or with no handoff at all), writes `lane.handoff_written` with the text of Tenbox: `summary` `Written by Tenbox: the session ended with no handoff.` and one line per such event (`Phase <n> planned: <name>`, `Phase <n> started`, `Phase <n> finished: <evidence>`, `Phase <n> skipped: <reason>`, `Task <id> added to phase <n>`), `next` `Read the events above and ask the user`, no traps and no open questions; with a handoff after the last such event it writes nothing, so a second run writes nothing new. Claude Code cannot block the end of a session, so Tenbox fills the gap itself. A failed read or write is swallowed, as for a task. A lane belongs to an organization of Tenport, and the path of the lane dir names it: `tenbox handoff` and the `SessionStart` hook, run in a lane dir, read the organization from there. Each other lane
command takes `--organization O` and sends it only when it is given (in the event, the body or
the query); without it Tenbox sends none, and Tenport takes the one organization of the user, or
refuses with 400 (`http`, exit 1, with the organizations of the user) when the user is in none or
in more than one. The `organization` that a command prints is the one that Tenport gives for the
lane (`lane open`, `lane start`, `lane show`), else the one that was given, left out when none was.

The lane events are `lane.opened`, `lane.phase_planned`, `lane.phase_started`,
`lane.phase_finished`, `lane.phase_skipped`, `lane.task_added`, `lane.task_after_added`, `lane.task_after_removed`, `lane.handoff_written`, `lane.decision_made` and `lane.closed` `{ reason }`; each has `organization`
and `lane`, and the `id` and `at` that every Tenport event has. A lane command sends its event
at once with `POST /events` and fails when Tenport does not take it: Tenport answers 409 with
its reason when a rule of the lane refuses the event, as for every Tenport event, so a failed
command has changed nothing and can run again. Without `TENPORT_URL` and
`TENPORT_TOKEN` a lane command is `no-tenport`.

## Repository layout

```
domain/       pure code: ids, checks, manifest schema, Tenport events, reports, lanes.ts (the
              lane events, the lane dir and the lane clones), organizations.ts, taskDirs.ts (the paths of a task
              dir), errors/
cli/          the tenbox CLI; entry cli/main.ts (layers: see CLAUDE.md)
  commands/     one file per CLI command
  application/  use cases
  infra/        git, gh, shell, processes, files, env, log, clock, http, tenport, docker,
                claude/ (Claude Code)
  test/         temporary projects and the CLI runner for tests
.claude-plugin/  plugin.json, marketplace.json: the repo root is the plugin `tenbox`
agents/       worker.md, reviewer.md, try.md
skills/       tenbox/SKILL.md, the skill for a session in any project; lane/ and handoff/, the
              skills of a lane session
hooks/        hooks.json: the hooks of the plugin
rules/        the Biome GritQL plugins of the lint check
machines/     the login sync (login/); see machines/README.md
docs/         reference.md, design.md and data-model.md
              (earlier designs), the icon
```

CI (`.github/workflows/ci.yml`) runs the typecheck, the tests, `biome check` and knip on each
pull request, on `ubuntu-latest`.

## Machines: `machines/`

The login sync, `machines/login/`, runs `tenbox agent login` whenever
`~/.claude/.credentials.json` changes: [Tenport](https://github.com/enojen/tenport) writes the
login to the Secret of your agent, and the computer needs no kubeconfig. Tenbox builds no box
image: the image, the cluster, the Job and the bucket belong to
[Tenyard](https://github.com/enojen/tenyard). See [`machines/README.md`](../machines/README.md).
