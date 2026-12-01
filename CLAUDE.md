# CLAUDE.md

Tenbox: a small CLI on top of Claude Code for one tracker task: it opens the task worktree and
a background session, runs the checks against a baseline, opens the PR and cleans up. Read
`docs/reference.md` first: it describes what is built today, and every statement in it must be true
of the code. Where code and reference disagree, fix one of them in the same change.
`docs/design.md` is the target design for later phases; it is not today's behaviour, so
never change it to match the code. When a task builds a piece of it, describe that piece in
`docs/reference.md`.

## Status

The old flow is removed: the workflows, the roles planner and runner, the plan, build and
review commands, groups, rounds, stats, notifications, the machine commands and the HTTP
server (it is the separate repo Tenport now). The new flow of `tenbox-new-flow-2026-12-01.md`
is being built; read its "Log" first.

What exists now: the commands `start` (worktree, task dir, setup, `claude --bg` with the prompt
`/tenbox <id>`), `queue`, `check`, `pr` (one PR per task), `close` (the cleanup), `attach`,
`agent add` and `agent login`, `task new` and `report`; the Linear, ClickUp and GitHub
trackers; the Tenport events `task.started` and `task.closed`; the box image (`machines/k8s/`)
and the login sync (`machines/login/`). `agents/worker.md`, `agents/reviewer.md`, both skills
and `machines/k8s/boot.sh` still describe or call the old commands and wait for a rewrite.

## Rules

- TypeScript on Bun, few dependencies, no Python. Code, docs and agent prompts in English.
  `machines/` is the exception: a Dockerfile, systemd units and bash that run on Ubuntu only.
- Must run on macOS and Linux from the first commit: `os.homedir()` and `path.join`, no
  GNU-only or BSD-only shell flags, hooks as `bun run hooks/<name>.ts`. Spawn only `git`,
  `gh`, `docker`, `claude` and tenbox itself (`process.execPath`).
- Every CLI command prints JSON on stdout; human text goes to stderr.
- Agent roles are Markdown with frontmatter in `agents/`; the skill is
  `skills/tenbox/SKILL.md`; check them against the current Claude Code docs, not memory.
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
| main checkout | The project's own clone, `~/wt/<project>/main` (`mainDir`). |
| worktree root | The directory that holds every project's checkouts, `~/wt` (`wtRoot`). |
| task worktree | The git worktree of one task, `~/wt/<project>/<id>` (`taskWorktree`). |
| task dir | Where one task's files live, `~/.tenbox/<project id>/<id>`: `task.md`, `task.json`, the check results and logs; `.tenbox` in the task worktree links to it (`taskDir`). |
| manifest | `tenbox.yaml` plus its local layers (`Manifest`). |
| setup | The manifest command that prepares a new task worktree, e.g. `bun install`. |
| check result | What `tenbox check` prints and writes to `.tenbox/checks.json` (`checks-full.json` for the `full` tier): the commit, the base, each check with its new failures, the summary (`CheckResult`). |
| check | One named command under `checks:`, in the tier `fast` or `full`; `tenbox check` runs the checks of one tier and writes the check result (`CheckTier`, `CheckRun`). |
| failure line | One output line of a check that matches the failure pattern (`FailureLine`). |
| baseline | The failure lines a check has on `main` at one commit (`Baseline`). |
| new failure | A failure line not in the baseline (after a rerun, one that both runs have); the only thing that fails a check. |
| flaky | A new failure line that only one of a check's two runs has (the first run or its rerun); listed under `flaky`, it does not fail the check. |
| fixed | A baseline failure line that no longer appears. |
| PR | The GitHub pull request of one task, found by its branch; `tenbox pr` gives it the state `created`, `updated`, `merged` or `conflict` (`PrState`, `TaskPr`). |
| role | A Tenbox subagent file in `agents/`: worker, reviewer. |
| command | One tenbox CLI command, the first word after `tenbox`: `start`, `check`, `pr` ...; the command table of `cli/main.ts` takes its name from `COMMAND` (`CommandName`). |
| agent | A coding agent of the user and its account in Tenport: kind `claude-code`, a name, and the claude.ai login that its runs use. `tenbox agent add <name>` adds one, the first is the default; `tenbox agent login [<name>]` sends `~/.claude/.credentials.json` to it, and Tenport writes it to the Secret `agent-<agent id>` and never gives it back (`agents`). |
| session | A background Claude Code session of one task (`claude --bg` in the task worktree), named by `names.session`; `tenbox start` starts it, `attach` opens the newest, `close` stops them (`sessions`). |
| tracker | The adapter to GitHub Issues, Linear or ClickUp (or none) (`Tracker`, `TrackerKind`). |
| Tenport event | `task.started` (`tenbox start`) or `task.closed` (`tenbox close`), sent to `POST <TENPORT_URL>/events` with `TENPORT_TOKEN`; nothing is sent without both (`TenportEvent`, `events.send`). Its names and fields are checked against `cli/test/tenport-openapi.json`, a copy of Tenport's `openapi.json`. |
| outbox | `~/.tenbox/<project id>/outbox/<event id>.json`: one file per Tenport event, written before the send and removed when Tenport takes it; each send sends every file oldest first and stops at the first that fails; a 409 counts as sent, and a 400 or a file that is not JSON is dropped (`outboxDir`). |

## Code rules

The roles carry the general code shape rules (`agents/worker.md`). For this repo also:

- Signatures use named types (`rules/named-parameter-types`). A shape used twice gets a name.
- A function takes its parameter object whole and destructures it in the body
  (`rules/no-destructured-parameters`).
- Layers and their direction: `domain/` imports nothing outside itself and stays pure: no clock,
  randomness, process, file system or network (`rules/pure-domain`; `ids.ts` makes random ids); `cli/infra/` imports
  only `domain/`; `cli/application/` imports both, directly: no ports bag, no dependency
  injection; `cli/commands/` imports all three. The one port is `Tracker`, because its
  adapter is chosen at run time. `cli/test/layers.test.ts` checks the `domain/`,
  `cli/infra/` and `cli/application/` rules.
- In `application/`, one module per glossary concept, named in the plural:
  `projects.get()`, `worktrees.ensure()`. A module is one file, or a folder whose `index.ts`
  exports the module object; other modules import only that. A function name does not repeat
  the module name.
- `domain/` is flat: one file per glossary concept, with the plural name of its application
  module (`domain/tasks.ts` ↔ `application/tasks.ts`). The file takes the bare noun: a
  qualified concept (task worktree, new failure) lives in the file of its noun.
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
- Check JSON text against a schema with `jsons.check(schema, text)`, JSON Lines with
  `jsons.checkLines(schema, text)` (`rules/use-jsons-check`).
  In `domain/`, `read*` reads a file and throws `badFileError` (`bad-file`); `parse*` reads
  `--json` or stdin input and throws `badInputError` (`bad-input`) (`rules/read-file-parse-input`).
  A missing file is null in `application/`; a broken one is an error.
- A file Claude Code writes (today: the credentials) is read with `claudeFiles.find`
  or `findLines` in `cli/infra/claude/`, against a schema of only the fields Tenbox reads: missing
  or broken is null, and broken gives one warning line on stderr. A JSONL line of a type Tenbox
  does not read passes the schema's catch-all member and is not counted (`rules/claude-files-only`).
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
  `strings`, `lists`, `durations`, `hashes`; `rules/utils-namespaces`); search there before writing one. Only pure, general
  functions: no Tenbox concept, no clock, no file system. Error helpers (`errorMessage`,
  `issueLines`, `failedState`) live in `domain/errors/index.ts`.
- Data that code counts comes from a schema or a JSON file, never from Markdown.
- Less code is always better: no code for a later phase (`unused` check, knip).

## Layout

```
domain/     pure code: ids, failure lines, manifest schema, checks, prs, tasks, Tenport events
            (event.ts), the Tracker port, worktrees.ts (names of worktrees, branches and sessions),
            taskDirs.ts (every path under ~/.tenbox), commands.ts, utils.ts, errors/ (`index.ts`:
            `TenboxError`, bad-file, bad-input; one file per kind: git, manifest, prs, tasks,
            tools, usage)
cli/        tenbox CLI, entry cli/main.ts; cli/args.ts reads the command line
  commands/     one file per CLI command, named after it; results.ts is their JSON output;
                help.ts holds the text of `tenbox help <command>`
  application/  use cases, and one module per glossary concept
    manifests  projects  worktrees/  tasks  setups  sessions  baselines  checks  agents  event
  infra/        the outside world: files, git, gh, shell, processes, env, clock, poll, nodeErrors,
                baselineStore, http, graphql, tenport (POST /events, the agents);
                claude/ (background sessions, claudeFiles, credentials, settings)
    tracker/      the Tracker adapters and makeTracker
  test/         tempProject.ts, cli.ts (runs the CLI in the test process, inProcess.ts, or as a process for stdin, bundle.ts), hermetic.ts (no real claude, gh or docker in PATH), fakeTools.ts and fakeGh.ts (gh answered in the test process), the end-to-end test and the
                layers test
agents/     worker.md, reviewer.md
skills/     tenbox/SKILL.md: when and how a session in any project uses tenbox;
            tenbox-babysitter/
rules/      Biome GritQL plugins of the lint check: rule.grit, bad.ts, good.ts, rule.md;
            rules.test.ts proves each one
machines/   k8s/ (the box image: Dockerfile, boot.sh; .github/workflows/box.yml pushes it to GHCR
            on every merge), login/ (the claude.ai login sync from your computer to your agent in
            Tenport)
docs/       design.md (the target design), reference.md, the icon
```

## Trying it

A scratch project for the first runs lives outside this repo, in `~/wt/tenbox-demo/`
(a small Bun + Hono API). `tenbox start DEMO-1 --title "..."` opens a worktree there.
