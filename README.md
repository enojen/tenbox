<p align="center">
  <img src="docs/tenbox-icon.svg" width="96" height="96" alt="Tenbox">
</p>

# Tenbox

Tenbox is a small CLI around one task and
[Claude Code](https://docs.claude.com/en/docs/claude-code). It opens a task worktree and a
background Claude Code session for the task, and runs the project's checks. It sends each step of
the work as an event to [Tenport](https://github.com/enojen/tenport), and it starts the next step
that Tenport names. After the merge, it cleans up.

> Early and changing fast. Interfaces and file formats may break between commits.

## Where Tenbox sits

Four repositories make one system:

| Repository | What it is |
|---|---|
| `tenbox` | This CLI and the Claude Code plugin `tenbox`: the agent work on one task |
| [`tenport`](https://github.com/enojen/tenport) | The backend: accounts, projects, lanes, agents, runs, events, the tracker, pull requests and reports |
| [`tenyard`](https://github.com/enojen/tenyard) | The Kubernetes cluster that runs Tenport and the runs; it also builds the box image |
| [`tenface`](https://github.com/enojen/tenface) | The web panel |

Tenbox keeps no copy of an event. Each event goes to Tenport at once (`POST /events`), and Tenport
folds the events of a task into its task state. Tenbox knows no tracker. It reads the task from
Tenport, which reads it from ClickUp or GitHub issues. Tenport opens and updates the pull request,
reads its CI, and closes the task when the pull request is merged. Tenbox keeps the git work: the
task worktree, the branch, the push and the cleanup.

## How a task runs

```
tenbox start TEN-1    task worktree ~/wt/<project>/TEN-1, branch feat/TEN-1, setup, task.started,
                      and a background session as tenbox:worker with /tenbox:tenbox TEN-1
  the worker          tenbox record, tenbox proof, tenbox check, tenbox try write, a review
tenbox done TEN-1     the gate: pushes the branch; Tenport writes gate.passed or refuses
tenbox next TEN-1     starts the step that Tenport names:
  check               tenbox check-run runs the full checks on a clean clone of the sha
  try                 the project runtime starts, and the try agent checks the running project
  pr-worker           a new session runs tenbox pr, and Tenport opens the pull request
  you merge           Tenport sees the merge and writes task.closed
tenbox close TEN-1    stops the sessions, removes the task worktree and deletes the branches
```

The worker session reads the task and its state in the `SessionStart` context. It writes its
intent, a proof for each behaviour, its decisions and a note. Then it runs `tenbox done`. The gate
refuses with `gate-refused` while a gap is open, for example a proof or a review that is missing.
You do not run `tenbox next` by hand: `tenbox done`, the check run, `tenbox try done` and the
`Stop` hook each start the next step. When the worker needs a decision, `tenbox ask` opens a card
and waits, and you answer it with `tenbox answer`.

**Try** checks the running project after a green full check. The worker writes the scenarios.
The check run builds the image `<project>:<sha>`. Then `tenbox next` starts the project runtime
from that image with `docker compose` and the project's `compose.yaml`, next to the try sidecar.
The try agent (`tenbox:try`) calls the project, reports each scenario with `tenbox try scenario`
and ends with `tenbox try done`. Each call, query and log read of the try agent is a Try record.

**On the cluster**, `tenbox start <id> --cluster` makes no task worktree on your computer. It
writes `task.started` with `runs_on: cluster` and asks Tenport for a run (`POST /runs`). A run is
one Job on Tenyard. The kinds of run are `worker-agent`, `check-run`, `project-runtime` and
`try-agent`. Tenyard builds the box image, and the box image holds this CLI.

**A lane** is one long piece of work in Tenport: its goal, its phases, the tasks of each phase and
its handoffs. `tenbox lane open` opens a lane, and `tenbox lane start` starts the lane session.
That session plans phases and tasks with `tenbox phase` and `tenbox task new`, and writes a
handoff with `tenbox handoff` for the session that continues.

## Requirements

Tenbox needs Bun, git and Claude Code, on macOS or Linux. The lane clones also need the GitHub
CLI (`gh`). The backing services of the full checks and Try need Docker. Every command that talks
to Tenport needs a Tenport server and your token there.

## Install

```sh
git clone https://github.com/enojen/tenbox.git ~/wt/tenbox/main
cd ~/wt/tenbox/main
bun install
bun link            # puts `tenbox` on your PATH
export TENPORT_URL=<your Tenport address> TENPORT_TOKEN=<your tbx_ token>
```

Every project runs the `tenbox` of this main checkout, so keep it on `main`. For Try, trust the
Tenbox home once: run `claude` in `~/.tenbox` and accept the prompt. For runs on the cluster, add
your agent with `tenbox agent add <name>` and send your claude.ai login with `tenbox agent login`.
`machines/login/` keeps that login in sync (see [`machines/README.md`](machines/README.md)).

## Usage

Add a `tenbox.yaml` to the project you work on:

```yaml
base: main
setup: bun install
checks:
  fast:
    types: bunx tsc --noEmit
    unit: bun test
  full:
    e2e: bun test e2e
```

`tenbox start` adds an `id:` to `tenbox.yaml` when it has none. Commit `tenbox.yaml` on the base:
`tenbox start` refuses a manifest that is not committed (`manifest-not-committed`).

Every command prints JSON on stdout and human text on stderr. `tenbox help <command>` prints the
flags, the output and an example of one command.

| Command | Does |
|---|---|
| `tenbox start <id>` | Opens the task worktree and starts the worker session; `--cluster` asks Tenport for a run |
| `tenbox attach <id>` | Opens the newest background session of the task in this terminal |
| `tenbox status <id>` | Shows the next step, the gaps of the gate and the open card |
| `tenbox record` / `tenbox proof` | Write the intent, a decision, a note and the proof of one behaviour |
| `tenbox check <id>` | Runs the checks of one tier; a failed check runs once more, and Tenport calls it flaky when it passes then |
| `tenbox try write\|show\|logs\|scenario\|done` | The scenarios of Try and the steps of the try agent |
| `tenbox done <id>` | Pushes the branch and asks Tenport to pass the gate |
| `tenbox next <id>` | Starts the step that Tenport names: `worker`, `check`, `try`, `pr-worker` or `none` |
| `tenbox pr <id>` | Asks Tenport to open or update the pull request |
| `tenbox ask <id>` / `tenbox answer <id>` | Opens a card for the user, and answers it |
| `tenbox close <id>` | After the merge: stops the sessions and removes the task worktree and the branches |
| `tenbox lane` / `tenbox phase` / `tenbox handoff` | Open, start, show and close a lane; plan its phases; write a handoff |
| `tenbox task show\|new\|add\|after` | Prints a task, opens a task in a phase, adds a task to a phase, or orders two tasks |
| `tenbox agent add <name>` / `agent login` | Adds your agent in Tenport and sends it the claude.ai login |
| `tenbox report` | Sends a bug or a missing piece of Tenbox or Tenyard to Tenport, where a person reads it |
| `tenbox hook <name>` | The Claude Code hooks of the plugin; Claude Code runs them, not you |

Flags and details: [`docs/reference.md`](docs/reference.md#the-cli-tenbox).

## What is in the repository

`cli/` is the CLI, with one file per command in `cli/commands/`. `domain/` is the pure code: the
ids, the manifest, the Tenport events and the lanes. The repository root is also the Claude Code
plugin `tenbox`: `.claude-plugin/`, the agents `tenbox:worker`, `tenbox:reviewer` and `tenbox:try`
in `agents/`, the skills in `skills/` and the hooks in `hooks/`. `rules/` holds the Biome plugins
of the lint check.

## Test

```sh
bun run typecheck
bun test
bunx biome check cli domain rules
bunx knip
```

CI runs the same on each pull request. The tests use real temporary git repositories and a fake
Tenport, with no real `claude`, `gh` or `docker`. The code rules are in [`CLAUDE.md`](CLAUDE.md).

## Documentation

- [`docs/reference.md`](docs/reference.md): every command, event and file, as built today.
- [`docs/try.md`](docs/try.md): how a try agent tries Tenbox itself against Tenport in try mode.
- [`docs/design.md`](docs/design.md): an earlier target design. Where it differs from the
  reference, the reference describes the code.

## Roadmap

Every open task of Tenbox and [Tenyard](https://github.com/enojen/tenyard) is on the
[board](https://github.com/users/enojen/projects/2): what is in progress, what comes next and
what is wanted later. The [milestones](https://github.com/enojen/tenbox/milestones) group the
tasks by theme.

## License

Tenbox is under the [Functional Source License 1.1, Apache 2.0 Future License](LICENSE)
(FSL-1.1-ALv2). You may use, change and share it for any purpose except a product or
service that competes with it. Two years after each release, that release becomes Apache 2.0.
Versions up to the `apache-2.0-final` tag stay under Apache 2.0.
