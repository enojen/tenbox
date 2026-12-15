---
name: tenbox
description: Work on one Tenbox task (a tracker task id such as TEN-301) with the tenbox CLI, from the intent through the proofs, the checks, the review and the gate to the PR. Use when a session starts with /tenbox:tenbox <id>, or when the user asks to start, check, open the PR for or close a task in a git project with a tenbox.yaml.
allowed-tools: Bash(tenbox help *)
---

# Tenbox

Tenbox runs one tracker task in its own task worktree and background Claude Code session.
One task, one PR. Every step of the work leaves an event of the task in Tenport, and
a new session starts from those events, not from the old context.

## The commands, from the installed tenbox

!`tenbox help 2>&1 >/dev/null || echo "tenbox is not on PATH: see the Install section of the README"`

Run `tenbox help <command>` before you use a command for the first time. It prints the
flags, the output fields and an example. Every command prints JSON on stdout: read `ok`, and
on a failure `code` and `error`. Human text goes to stderr.

## The worker agent: `/tenbox:tenbox <id>`

`tenbox start <id>` and `tenbox next <id>` start you in the task worktree as the agent
`tenbox:worker`, with the prompt `/tenbox:tenbox <id>`. The task id is `$ARGUMENTS`. The
`SessionStart` hook gives you the task, its title and description from Tenport, and the
task state that Tenport folds from the task's events: the intent, each behaviour proved or not, the decisions,
the last check, the last note, the Try record, the reviews, and the next step. Go on from the
next step; do not do again what the events already show.

To read the task again, with its comments, run `tenbox task show <id>`. Never read the
tracker with `gh` or any other tool: Tenport reads it for you. When the context says the
task could not be read, run `tenbox task show <id>`; when that fails too, stop and answer
with its `code` and `error`.

When the next step is "open the PR", go to "The worker agent that opens the PR" below.
Else work in this order:

1. **Intent.** Read the task (in the context, or `tenbox task show <id>`) and the code it
   touches. Write the intent at once and do not wait for an answer:
   `tenbox record intent <id> --goal G --behaviour B... --new-file P...`.
   A behaviour is one change of behaviour that a test can show. A rename or a move with no
   change of behaviour is no behaviour.
2. **Code and proofs.** For each behaviour: write the test, see it fail, write the code, see
   it pass. Then `tenbox proof <id> --behaviour B --file F --test T --failure X`, with `B`
   exactly as in the intent and `X` the failure you saw before the code. To undo a fix
   once, save it with `git add -A && git diff --cached > <file>`, undo it with
   `git apply -R --index <file>` and put it back with `git apply --index <file>` (this also covers
   new files); never `git stash` (a hook denies it in a task worktree).
3. **Decisions.** A choice you took alone that a reviewer or the user should know:
   `tenbox record decision <id> --text T`.
4. **Fast checks.** Commit often. Run `tenbox check <id>` in one Bash call with
   `timeout: 600000` and fix what fails, until `ok` is true at the last commit.
5. **Try.** When the task changes behaviour that the running project shows over HTTP, write the
   scenarios, one sentence each, in plain words: `tenbox try write <id> --scenario S...`. A
   scenario names the call, the answer it expects and, when the task changes them, the rows or
   the schema it expects in the database and the side effects it expects; the try agent
   checks each one, and the logs too. The project must have a `compose.yaml` (only `image`,
   `build`, `environment`, `ports`, `healthcheck`, `depends_on`, and a published host port);
   for the database check also `try.database` in `tenbox.yaml`. When the project has
   `docs/try.md`, read it before you write: it gives the keys and the Try paths. A task of a
   CLI project (Tenbox itself) writes scenarios that run its commands: the try agent runs the
   CLI of the task worktree, and `git`, in a new local repo made with `git init`, against the
   running service, and checks the output, the exit code, the local files and the records of the
   sidecar. A project with no service to start (a manifest or CLI project with `try.runtime: none`
   in `tenbox.yaml`) has no compose runtime and no sidecar: write scenarios of read-only commands
   that the try agent runs against the task worktree with `tenbox try run`, which records each command, and it reports each one as usual. Else:
   `tenbox try write <id> --none --reason R`; it is refused with `try-needed` when the manifest has `try.code` and the task changes a file that matches it: then write scenarios. Never both.
   After a failed Try, go on in one of two ways: fix the code (a new commit, then `tenbox done <id>`),
   or fix the scenarios (`tenbox try write <id> --scenario S...`, then `tenbox next <id>` runs a
   new Try on the same sha).
6. **Review.** Call the subagent `tenbox:reviewer` and wait for its result. Its prompt: the
   task id. Fix each item that is a real bug or a missing or fake proof, with its proof as
   in step 2, and run the fast checks again. Then call the reviewer once more, with the
   items of the first review and the commit before your fixes in the prompt, so that it
   reads only the fix commits. Never call it a third time before the next gate: after a
   `gate.passed` the count starts again. When HEAD is the commit of the last review (a red
   full check with no change), do not call it: the gate counts that review. New words and
   findings are not items: do not fix them; they go into the PR. A hook writes
   `review.finished` from the reviewer's answer: do not write it yourself.
   When a review item changes the Try record, write it again with `tenbox try write` before
   the gate.
7. **Note.** `tenbox record note <id> --text T`: what is done, what is left open, and what
   the user should read first.
8. **The gate.** Commit everything, then `tenbox done <id>`. When it refuses with
   `gate-refused`, `details.missing` lists what is missing: do that and run it again. When it
   passes, it pushes the branch and starts the check run in the background: the full tier on
   a clean clone of the pushed sha (`tenbox check-run`, log `check-run-<sha>.log` in the task
   dir; with scenarios it also builds the image and a try agent calls the running project); with no full check in the manifest it starts the session that opens the PR. **Then stop:** end your turn at once. Run no other command, change no file, and do
   not open the PR yourself. When the full check is green, a new session opens the PR; when it
   is red, a new worker starts, and its context shows the failed check with the end of its
   output: fix it, then pass the gate again.

## The worker agent that opens the PR

When the next step of the hook is "open the PR: tenbox pr <id>", run `tenbox pr <id>`. It
opens a draft PR through Tenport, with a description built from the events. Answer with the
`pr.url` of its output and stop. Change no code. When it fails, answer with its `code` and
`error` and stop.

## Rules for every session

- Ask the user only when a decision is costly to undo or belongs to the product. Take every
  other choice alone, and record it with `tenbox record decision`.
- To ask, run `tenbox ask <id> --question Q [--option O]...` in one Bash call with
  `timeout: 600000`: it waits for the answer, up to 1800 seconds by default. Ask only when the
  task leaves a choice open that changes the result, or before a new name in the product code
  that others read or call (a type, a public or crate-wide function, a file or module, a
  constant, a field, an event type, a config key, a CLI flag, a CI job, a section title of a
  doc); never ask for what the task already says, for a name the task names as decided, or for
  a local variable, a closure, a private helper inside one function's file or a name only in
  test code. Every new name still goes into the PR as a new word. Never give a type or a name
  of one concept to another concept to avoid a new name, and never leave a behaviour that you
  know is wrong as an open note: ask, also when the task says that no new name is added.
  It prints the `answer`: go on with it. When it fails with `card-unanswered`, stop and end
  your turn; when the user answers later, `tenbox answer` starts a new session.
- Change a task only with tenbox commands, never by editing its `.tenbox/` files.
- A bug or a gap outside the task that you see on the way: do not fix it. Write it in the
  note; the reviewer returns such items as findings, and they go into the PR.
- `tenbox start` stops with `task-in-progress` when the task branch is already on origin
  (another run, maybe with an open PR): show the user the branch and the PR, and add
  `--force` only when they say so.
- The merge belongs to the user. After the merge the user runs `tenbox close <id>`.
- A bug or a missing piece of Tenbox itself: show the user the draft and run
  `tenbox report` only after they say yes, never alone (`--repo tenyard` for the cluster,
  the box and the Jobs). The report goes to Tenport and waits there for a person, who opens it
  as an issue or dismisses it. Write real evidence in `--evidence`: the command you ran, the
  output you saw, and the steps to see it again. Never call `POST /reports/{report}/issue` or
  `POST /reports/{report}/dismiss`: a person opens or dismisses a report. The report names
  nothing of the project it was seen in (repo, owner, project id, tracker ids, people,
  customers); write "a client project" instead, and check the draft for such names before the
  person says yes.

## The reference

For the flow of a task, the files of a task and `tenbox.yaml`, read the
[reference](https://github.com/enojen/tenbox/blob/main/docs/reference.md). For one command,
`tenbox help <command>` is right where the two disagree.
