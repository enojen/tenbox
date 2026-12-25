# CLAUDE.md

Tenbox: a small CLI on top of Claude Code for one tracker task: it opens the task worktree and
a background session, runs the checks, asks Tenport to open the PR and cleans up. Read
`docs/reference.md` first: it describes what is built today, and every statement in it must be true
of the code. Where code and reference disagree, fix one of them in the same change.
`docs/design.md` is an earlier target design; it is not today's behaviour, so
never change it to match the code. When a task builds a piece of it, describe that piece in
`docs/reference.md`.

## Status

The old flow is removed: the workflows, the roles planner and runner, the plan, build and
review commands, groups, rounds, stats, notifications, the machine commands and the HTTP
server (it is the separate repo Tenport now). The new flow of `tenbox-new-flow-2026-12-01.md`
is being built; read its "Log" first.

What exists now: the commands `start` (worktree, task dir, setup, `claude --bg` with the Tenbox
plugin, the agent `tenbox:worker` and the prompt `/tenbox:tenbox <id>`), `check`, `check-run`, `close` (the
cleanup), `attach`, `record`, `proof`, `try write`, `try show`, `try logs`, `try scenario`, `try done`, `hook session-start`, `hook session-end`, `hook subagent-stop`, `hook stop`, `hook pre-tool-use`, `status`,
`ask`, `answer`, `task show`, `task new`, `task add`, `task after`, `lane open`, `lane start`, `lane show`, `lane list`, `lane decision`, `lane close`, `phase plan|start|finish|skip`, `handoff`, `pr`, `done`, `next`, `agent add`, `agent login`, `report` and `help`; the Tenport events
`task.started`, `check.finished`, `task.closed`, `session.started`, `session.stopped`, `intent.written`,
`decision.made`, `note.added`, `proof.recorded`, `try.written`, `try.finished`, the Try records (`try.call_made`, `try.db_queried`, `try.logs_read`, `try.scenario_finished`), `runtime.failed`, `card.opened`, `card.answered`, `card.expired` and `review.finished`, sent to Tenport at once (Tenbox keeps no copy); the task state and the gate of Tenport (`GET /tasks/{task}/state`, `POST /tasks/{task}/gate`, which writes `gate.passed`); the lane events (`lane.opened`, `lane.phase_planned`,
`lane.phase_started`, `lane.phase_finished`, `lane.phase_skipped`, `lane.task_added`, `lane.task_after_added`, `lane.task_after_removed`, `lane.handoff_written`, `lane.decision_made`, `lane.closed`), sent to
Tenport at once; reading the events of a task from Tenport;
the Claude Code plugin (the repo root: `.claude-plugin/`, `skills/`, `agents/`, `hooks/`); and
the login sync (`machines/login/`). The box image is not built here any more: it moves to
Tenyard (`tenbox-box-to-tenyard-2026-12-02.md`).

Tenbox knows no tracker: the tracker moves to Tenport
(`tenbox-tracker-to-tenport-2026-12-02.md`). Of a task, Tenbox knows only the task id; it
reads the task from Tenport (`GET /tasks/{task}`), for `tenbox task show` and the
`SessionStart` context.

## Rules

- TypeScript on Bun, few dependencies, no Python. Code, docs and agent prompts in English.
  `machines/` is the exception: systemd units and bash that run on Linux with systemd only.
- Must run on macOS and Linux from the first commit: `os.homedir()` and `path.join`, no
  GNU-only or BSD-only shell flags; each hook in `hooks/hooks.json` only calls
  `tenbox hook <name>`. Spawn only `git`,
  `gh`, `docker`, `claude` and tenbox itself (`process.execPath`).
- Every CLI command prints JSON on stdout; human text goes to stderr. The one exception is `tenbox lane show --text`, which prints plain text.
- The repo root is a Claude Code plugin named `tenbox`: `.claude-plugin/plugin.json` (no
  version), `.claude-plugin/marketplace.json`, the roles in `agents/` (Markdown with
  frontmatter; plugin agents ignore `permissionMode`, `hooks` and `mcpServers`), the skills
  `skills/tenbox/SKILL.md`, `skills/lane/SKILL.md` and `skills/handoff/SKILL.md`, and
  `hooks/hooks.json`. Its names are namespaced: `/tenbox:tenbox`, `/tenbox:lane`, `/tenbox:handoff`,
  `tenbox:worker`, `tenbox:reviewer`, `tenbox:try`. Check them against the current Claude Code docs, not memory.
- Every project runs the tenbox of the main checkout of this repo (`bun link`). Keep the main checkout on `main` and work only in task worktrees.
- `README.md` stays short: what Tenbox is, why, and how to start. A feature, a command or a
  number goes to `docs/reference.md`, not to the README. If the README ever needs more, it gets
  one "Commands" section with a line per command.
- Do not commit unless asked.

## Glossary

One name per concept, in code, docs, prompts and JSON. Code names in brackets.

| Term | Meaning |
|---|---|
| task | One tracker item, worked on from start to close. |
| task id | The tracker's id, `TEN-301`; letters, digits, `_`, `-` (`TaskId`). |
| project | One repository Tenbox works on; its name comes from `project:` or the directory (`Project`). |
| project id | The project's id in `tenbox.yaml`: 6 characters, a-z and 0-9, e.g. `k7f3qa`; stays when the name changes (`ProjectId`). |
| main checkout | The project's own clone, the directory that holds `.git`; by habit `~/wt/<project>/main` (`mainDir`). |
| worktree root | The directory that holds every project's checkouts, `~/wt` (`wtRoot`). |
| task worktree | The git worktree of one task, `~/wt/<project>/<id>` (`taskWorktree`). |
| project home | `~/.tenbox/<project id>`: the task dirs of one project (`projectHome`). |
| task dir | Where one task's files live, `<id>` in the project home: the check logs and the Try files; `.tenbox` in the task worktree links to it (`taskDir`). |
| manifest | `tenbox.yaml` plus its local layers (`Manifest`). |
| setup | The manifest command that prepares a new task worktree, e.g. `bun install`. |
| check result | What `tenbox check` prints: the sha, each check with both exit codes, and the `ok` and summary that Tenport wrote into its `check.finished` (`CheckResult`). |
| check | One named command under `checks:`, in the tier `fast` or `full`; `tenbox check` runs the checks of one tier, sends the raw outcome of each to Tenport and prints the check result (`CheckTier`, `CheckOutcome`). |
| failed | A check whose command exits with a code other than 0 in its first run and in its rerun; the only thing that makes a check result not `ok`; Tenport decides it from `exit_code` and `rerun_exit_code`. |
| flaky | A check that failed in its first run and passed in its rerun; it does not fail, and Tenport's summary names it. |
| PR | The GitHub pull request of one task, found by its branch; Tenport opens it when `tenbox pr` asks (`POST /pull-requests`), `tenbox close` asks Tenport whether it is merged (`GET /pull-requests`) (`PullRequest`). |
| role | A Tenbox agent file in `agents/`, an agent of the plugin: worker (`tenbox:worker`, the main session of a task), reviewer (`tenbox:reviewer`, a subagent that ends with a JSON block), try (`tenbox:try`, the agent that calls the running project over HTTP) (`PLUGIN_AGENT`). |
| review | What the reviewer returns; `review.finished` carries its `message` as it is, and Tenport keeps from its last JSON block: `items` to fix (`file`, `lines` when known, `reason`), `new_words` (`word`, `meaning`) and `findings` outside the task (`title`, `why`, `what`, `done`); `sha` is the `HEAD` of the task worktree when the hook wrote it; `agent` is the `agent_id` of the reviewer, and the task state keeps one review per `agent`; `text` holds the reviewer's message when it has no JSON block of that shape (`ReviewItem`, `reviewItemLine`). |
| check run | The full tier on a clean clone of one pushed sha, after `gate.passed`: `tenbox check-run <id> --sha <sha>` clones the project at that sha into a temporary directory, runs the manifest setup and the full checks there, writes `check.finished { tier: full, sha, checks }`, removes the clone and then does what `tenbox next` does. On this computer `tenbox done` and `tenbox next` start it in the background for the step `check`, with its output in `check-run-<sha>.log` in the task dir; for a task on the cluster Tenport starts it as a `check-run` run and `tenbox check-run` then starts no next step (`checkRuns`, `runCheckRun`). |
| Try | The check of the running project over HTTP, after a green full check. The worker writes scenarios (`tenbox try write --scenario S`, `try.written { scenarios }`); the check run builds the image `<project>:<sha>`; `tenbox next`, for the step `try`, starts the project runtime (first `docker compose -p tenbox-<project>-<id> down -v` and an empty try directory, so each try agent starts clean; then `docker compose -p tenbox-<project>-<id> up -d --wait` from `compose.yaml`, which may only have the service keys `image`, `build`, `environment`, `ports`, `healthcheck` and `depends_on`, else `compose-unsupported`) and the try agent (`tenbox:try`, in the empty directory `<TENBOX_HOME>/try/<project id>-<id>`, which the Tenbox home must trust once: `claude` in `~/.tenbox`); the agent reads `tenbox try show`, calls the project through the try sidecar with `curl`, reports each scenario with `tenbox try scenario` (`try.scenario_finished`) and ends with `tenbox try done`, which needs a report of each scenario and writes `try.finished { sha, ok, errors }` from them, one Try run for a sha; the directory stays until the next Try or `tenbox close`; at most two Try runs: after a first red run the step is `worker` (its context shows the errors, it passes the gate again and the new sha gets a second Try), after a second red run or a green one `pr-worker`; when the runtime or the try agent cannot start (`compose-unsupported`, `docker`, `claude`), `tenbox next` writes `runtime.failed { sha, reason }`, runs `docker compose down -v` and the step is `worker` (a `runtime.failed` is no Try run) (`tryScenarios`, `TryRun`, `RuntimeFailure`, `tries`, `Compose`). |
| run | One Job of Tenport on the cluster, asked with `POST /runs` and named in its answer; the kinds are `worker-agent`, `check-run`, `project-runtime` and `try-agent`. A task whose `task.started` has `runs_on: cluster` (`tenbox start --cluster`; absent or `local` is a task on the user's computer) has its runs started by Tenport, not by Tenbox: `tenbox start --cluster` asks for the first worker agent run, and Tenport starts each later step run when it stores the event that ends a step; `tenbox next` on such a task asks Tenport for the step (`POST /tasks/{task}/next?project=<project id>`, for a person when a chain stopped) and prints its `step` and `run`, and `tenbox done`, `tenbox answer` and `tenbox check-run` start no run (`runs`, `RunKind`, `NewRun`, `RunsOn`, `runsOnCluster`). |
| command | One tenbox CLI command, the first word after `tenbox`: `start`, `check`, `close` ...; its name is its key in the command table of `cli/main.ts` (`COMMANDS`). |
| agent | A coding agent of the user and its account in Tenport: kind `claude-code`, a name, and the claude.ai login that its runs use. `tenbox agent add <name>` adds one, the first is the default; `tenbox agent login [<name>]` sends `~/.claude/.credentials.json` to it, and Tenport writes it to the Secret `agent-<agent id>` and never gives it back (`agents`). |
| session | A background Claude Code session of one task (`claude --bg` in the task worktree, with `--plugin-dir` the tenbox checkout, `--agent tenbox:worker` and the prompt `/tenbox:tenbox <id>`), named by `names.session`; `tenbox start` and `tenbox next` start it, `attach` opens the newest, `close` stops them (`sessions`). |
| Tenport event | `task.started` (`tenbox start`), `check.finished` (`tenbox check`), `task.closed` (`tenbox close`), `session.started` (`tenbox hook session-start`), `session.stopped` (`tenbox hook session-end`), `review.finished` (`tenbox hook subagent-stop`), `intent.written`, `decision.made`, `note.added` (`tenbox record`), `proof.recorded` (`tenbox proof`), `try.written` (`tenbox try write`), `try.finished` (`tenbox try done`), `try.call_made` and `try.db_queried` (`tenbox try scenario` and `tenbox try done`, from the try sidecar), `try.logs_read` (`tenbox try logs`), `try.scenario_finished` (`tenbox try scenario`), `runtime.failed` (`tenbox next`), `card.opened` (`tenbox ask`), `card.answered` (`tenbox answer`), `card.expired` (`tenbox ask`); sent at once with `POST <TENPORT_URL>/events`, and the command fails when Tenport does not take it or without `TENPORT_URL` and `TENPORT_TOKEN` (`no-tenport`); Tenbox keeps no copy (`TenportEvent`, `events.save`). Its names and fields are checked against `cli/test/tenport-openapi.json`, a copy of Tenport's `openapi.json`. |
| card | A decision the worker asks the user: `tenbox ask` writes `card.opened { question, options }` and waits; its `card` is the id of that event. `tenbox answer` writes `card.answered { card, answer }` for the open card (the last `card.opened` with no answer). Errors: `card-unanswered` (no answer in `--timeout`, default 1800 s), `no-card` (`Card`, `cardAnswer`). |
| try sidecar | The container next to the project in a Try (`ghcr.io/enojen/tenport-try-sidecar`, service `try-sidecar`): it shares the network of the service that publishes the address, passes each call on to it and records it, runs `POST /db` on a copy of the database and records it, and gives the records at `GET /records` (`TRY_SIDECAR`, `tryCompose`, `SidecarRecord`). |
| Try record | An event of one step of the try agent: `try.call_made` or `try.db_queried` (a record of the try sidecar, with `started_at` and `duration_ms`) or `try.logs_read`, with the `sha` of the last `gate.passed`; it keeps at most 50 rows or lines and 64 KiB, and `truncated: true` says it was cut (`tryCallMade`, `tryDbQueried`, `tryLogsRead`, `limitItems`, `limitAnswer`). |
| scenario report | `try.scenario_finished { sha, scenario, text, ok, errors }` from `tenbox try scenario`; `tenbox try done` takes the last report of each scenario and refuses with `unreported-scenarios` when one has none (`ScenarioReport`, `scenarioOutcome`). |
| report | A bug or a missing piece of Tenbox or Tenyard, with its evidence; `tenbox report` sends it to `POST <TENPORT_URL>/reports`, and it waits in Tenport until a person opens it as a GitHub issue or dismisses it (`ReportDraft`, `NewReport`, `Report`). |
| tenport-busy | The error of a Tenport request that Tenport answers with 503 or 429 and a `Retry-After`, because GitHub limits it or the user sends too many requests: after three tries more, or at once when `Retry-After` is over 300 seconds (`tenportBusyError`). |
| task state | What the events of a task say now, as Tenport folds them: `GET /tasks/{task}/state` with `head`, `clean` and `full_checks` answers the next step and its `sha`, the gaps of the gate, `waits_for` (the first open task that the task waits for, or null; `tenbox start` reads it), the unproved behaviours, the open card, the failed full check and the Try failure at the gate, and the fold itself (`state`); `POST /tasks/{task}/gate` answers the same and its `warnings` and writes `gate.passed`. `tenbox status`, `tenbox next`, `tenbox done`, `tenbox ask`, `tenbox answer`, `tenbox check-run`, `tenbox start`, `tenbox try`, `tenbox pr` and `tenbox hook session-start` read it, and Tenbox writes the text of the `SessionStart` context from it (`FoldedTask`, `TaskState`, `getFoldedTask`). |
| organization | An organization of Tenport, `o-k3x9qa`; a lane belongs to one. A lane command takes `--organization`, else the one organization of `GET /me` (`pickOrganization`, `organizations`). |
| lane | One long piece of work in Tenport: its goal, its phases in order, the tasks of each phase and its handoffs. Tenbox keeps no lane data and sends the lane events (`lane.*`) to Tenport at once, as every Tenport event (`Lane`, `LaneEventBody`, `lanes`). |
| lane id | The short name the user gives a lane, `thin-tenbox`: a-z, 0-9 and `-` (`LaneId`). |
| lane dir | `<TENBOX_HOME>/lanes/<organization>/<lane id>`, the directory of one lane; its path names the organization and the lane, so a command run in it needs no `--organization`: it holds only the lane clones; `tenbox lane open` makes it, `tenbox lane start` makes it when it is missing and starts the lane session in it, `tenbox handoff` reads the lane from it (`laneDir`, `laneOfDir`). |
| lane clone | A clone of the repo of one project of the lane in the lane dir, `<lane dir>/<project name>`, from the `repo` of its `projects` in `GET /lanes/{lane}`; `tenbox lane start` clones it with `gh repo clone`, or pulls it when it exists. The lane session reads code there and never changes it: a task changes code in its task worktree (`LaneClone`, `laneCloneDir`, `ensureClones`). |
| lane session | The background Claude Code session of one lane, `claude --bg` in the lane dir with the Tenbox plugin, named `lane-<lane id>`, with the prompt `/tenbox:lane <lane id>`; `tenbox lane start` starts it, or keeps the one that runs (`laneSessionName`, `LANE_PROMPT_COMMAND`). |
| phase | One part of a lane, by its number in the lane, with a name, a "done when" text and a state (`planned`, `started`, `finished`, `skipped`); it has no task or many. "step" stays the name of a chain step, never a phase (`PHASE_STATE`). |
| handoff | What a session writes for the session that continues a lane: `summary`, `next`, `traps`, `open_questions`; `tenbox handoff` sends `lane.handoff_written`, and `tenbox lane show` prints the last one, as `GET /lanes/{lane}` gives it (`Handoff`). |

## Code rules

The roles carry the general code shape rules (`agents/worker.md`). For this repo also:

- Signatures use named types (`rules/named-parameter-types`). A shape used twice gets a name.
- A function takes its parameter object whole and destructures it in the body
  (`rules/no-destructured-parameters`).
- Layers and their direction: `domain/` imports nothing outside itself and stays pure: no clock,
  randomness, process, file system or network (`rules/pure-domain`; `ids.ts` makes random ids); `cli/infra/` imports
  only `domain/`; `cli/application/` imports both, directly: no ports bag, no dependency
  injection; `cli/commands/` imports all three. There is no port.
  `cli/test/layers.test.ts` checks the `domain/`,
  `cli/infra/` and `cli/application/` rules.
- In `application/`, one module per glossary concept, named in the plural:
  `projects.get()`, `worktrees.ensure()`. A module is one file, or a folder whose `index.ts`
  exports the module object; other modules import only that. A function name does not repeat
  the module name.
- `domain/` is flat: one file per glossary concept, with the plural name of its application
  module (`domain/projects.ts` ↔ `application/projects.ts`). The file takes the bare noun: a
  qualified concept (task worktree, check result) lives in the file of its noun.
- Errors come from named functions in `domain/errors/<kind>.ts`, never `new TenboxError(`
  elsewhere (`rules/errors-from-domain`).
- No `JSON.parse(JSON.stringify(x))`: copy with `structuredClone` (`rules/no-json-roundtrip`).
- In `*.test.ts`, no ternary inside `expect(...)`: assert each case (`rules/no-conditional-expect`).
- In `*.test.ts`, never take a caught error out of a catch; use `toThrow` or `rejects`
  (`rules/no-caught-error-in-tests`).
- `application/` calls the named git functions in `infra/git.ts` (`rules/no-raw-git-in-application`).
  A tool's file format or command line lives in `infra/`.
- Start a process only through `cli/infra/processes.ts` (`rules/no-raw-spawn`).
- Parse JSON only with `jsons.parse` / `jsons.check` from `domain/utils.ts` (`rules/no-raw-json-parse`).
- Check JSON text against a schema with `jsons.check(schema, text)` (`rules/use-jsons-check`).
  In `domain/`, a `read*` function reads the text of one Tenbox file (`readSessionStartInput`).
  A missing file is null in `application/`; a broken one is an error.
- Outside `domain/` and `cli/infra/`, read a Tenbox file with a `read*` function in `domain/`
  (`rules/json-readers-in-domain`).
- Write a JSON file with `files.writeJson` (`rules/write-json-once`).
- Verbs in module APIs: `get` (throws when missing), `find` (null when missing), `ensure`
  (creates when missing, keeps what exists), `save`, `update`, `remove`, `run`. One verb, one
  meaning.
- Tests run against real temporary git repositories and directories, not fakes.
- Prove first: no fix and no feature on a guess. Write the test, see it fail, write the code,
  see it pass; for a fix, undo it once and see the test fail again (`agents/worker.md`).
- The `lint` check owns the rules on await, casts, magic numbers and import order: the
  plugins in `rules/` (one folder per rule, with `rule.md`) and the rules in `biome.json`.
- Biome formats `cli/`, `domain/` and `rules/` at 100 columns (`biome.json`); the `format` check fails
  on unformatted code. Run `bunx biome format --write cli domain rules` before a commit.
- A branded type has one constructor function.
- `exactOptionalPropertyTypes` is on: `a?: T` = the key may be missing; `a: T | undefined` = the key
  is always set. Never both.
- Generic helpers live in `domain/utils.ts`, grouped in plural namespaces (`jsons`, `objects`,
  `strings`, `durations`; `rules/utils-namespaces`); search there before writing one. Only pure, general
  functions: no Tenbox concept, no clock, no file system. Error helpers (`errorMessage`,
  `issueLines`, `failedState`) live in `domain/errors/index.ts`.
- Data that code counts comes from a schema or a JSON file, never from Markdown.
- Less code is always better: no code for a later phase (`unused` check, knip).

## Layout

```
domain/     pure code: ids, manifest schema, agents, checks, projects, Tenport events
            (events.ts), lanes.ts (the lane events, the lane dir, the lane clones), organizations.ts, reports, compose.ts (the Try compose file, the image and the compose project names), worktrees.ts (names of task worktrees and their
            branches), sessions.ts (session names, the input and the text of the SessionStart hook), taskDirs.ts (the paths of a task dir), utils.ts, errors/ (`index.ts`:
            `TenboxError`; one file per concept: agents, cards, checks, docker, events, git, lanes,
            manifests, organizations, reports,
            sessions, tasks, tools, tries, usage, worktrees)
cli/        tenbox CLI, entry cli/main.ts; cli/args.ts reads the command line
  commands/     one file per CLI command, named after it; results.ts is their JSON output;
                help.ts holds the text of `tenbox help <command>`
  application/  use cases, and one module per glossary concept
    manifests  projects  worktrees/  setups  sessions  checks  checkRuns  agents  events  tries
    lanes  organizations  runs  composes  backingServices
  infra/        the outside world: files, git, gh, shell, processes, env, log, clock, nodeErrors,
                http, tenport (POST /events, GET /tasks/{task}, the agents, POST /reports,
                POST /pull-requests, GET /me, GET /projects, the lanes);
                docker (build, compose up and down), claude/ (background sessions, credentials)
  test/         tempProject.ts, cli.ts (runs the CLI in the test process, inProcess.ts), hermetic.ts (no real claude, gh or docker in PATH), fakeTools.ts (a tool such as gh answered in the test process), the end-to-end test and the
                layers test
.claude-plugin/  plugin.json and marketplace.json: the repo root is the Claude Code plugin `tenbox`
agents/     worker.md, reviewer.md, try.md: the agents of the plugin
skills/     tenbox/SKILL.md: when and how a session in any project uses tenbox; lane/SKILL.md and
            handoff/SKILL.md: the lane session and its handoff
hooks/      hooks.json: SessionStart, SessionEnd, SubagentStop of tenbox:reviewer, Stop and PreToolUse of Bash, each `tenbox hook <name>`
rules/      Biome GritQL plugins of the lint check: rule.grit, bad.ts, good.ts, rule.md;
            rules.test.ts proves each one
machines/   login/ (the claude.ai login sync from your computer to your agent in Tenport)
docs/       reference.md, try.md (the Try guide of Tenbox itself), design.md and data-model.md
            (earlier designs), the icon
```

## Trying it

A scratch project for the first runs lives outside this repo, in `~/wt/tenbox-demo/`
(a small Bun + Hono API). `tenbox start DEMO-1` opens a worktree there.
