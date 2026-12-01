<p align="center">
  <img src="docs/tenbox-icon.svg" width="96" height="96" alt="Tenbox">
</p>

# Tenbox

Tenbox is a small CLI around one tracker task and
[Claude Code](https://docs.claude.com/en/docs/claude-code): it opens a worktree and a background
session for the task, runs the project's checks against a baseline, opens the pull request and
cleans up after the merge.

> Early and changing fast. Interfaces and file formats may break between commits.

## Why Tenbox

**Many tasks at once.** Each task gets its own worktree, branch and background Claude Code
session, so you start the next task while the last one runs.

**New failures only.** Checks compare against a baseline from the base branch: a failure that
was already there does not block the task, and a new one cannot hide.

## Requirements

Bun, git, the GitHub CLI (`gh`) and Claude Code, on macOS or Linux. A tracker (GitHub Issues,
Linear or ClickUp) is optional.

## Install

```sh
git clone https://github.com/enojen/tenbox.git ~/wt/tenbox/main
cd ~/wt/tenbox/main
bun install
bun link            # puts `tenbox` on your PATH
```

## Usage

Add a `tenbox.yaml` to the project you work on:

```yaml
base: main
setup: bun install
checks:
  types: bunx tsc --noEmit
  unit: bun test
```

Then run one task:

```sh
tenbox start TEN-1 --title "Add rate limits"   # worktree, branch, and a Claude Code session in the background
tenbox attach TEN-1                             # open that session
tenbox check TEN-1                              # run the checks; only new failures fail
tenbox pr TEN-1 --ready                         # push and open the PR
tenbox close TEN-1                              # after the merge: clean up, set the tracker to done
```

Every command prints JSON on stdout and human text on stderr.

## Commands

| Command | Does |
|---|---|
| `tenbox start <id>` | Opens the task worktree and starts the task's background session |
| `tenbox queue <id>` | Sets the tracker task to queued |
| `tenbox attach <id>` | Opens the task's background session |
| `tenbox check <id>` | Runs the checks; only new failures fail |
| `tenbox pr <id>` | Pushes and opens or updates the PR |
| `tenbox close <id>` | After the merge: cleans up, sets the tracker to done |
| `tenbox agent add <name>` / `agent login` | Adds your agent in Tenport and sends it the claude.ai login |
| `tenbox task new` | Opens a task in the project's tracker |
| `tenbox report` | Opens a bug or a missing piece of Tenbox itself as an issue |

Flags and details: [`docs/reference.md`](docs/reference.md#the-cli-tenbox).

## Documentation

- [`docs/reference.md`](docs/reference.md): every command and file, as built today.
- [`docs/design.md`](docs/design.md): the target design for later phases.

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
