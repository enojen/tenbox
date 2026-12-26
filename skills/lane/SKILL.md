---
name: lane
description: Lead one Tenbox lane, a long piece of work in phases and tasks, from its lane session. Use when a session starts with /tenbox:lane <lane>, or when the user asks where a lane stands, to plan its phases or to add its tasks.
argument-hint: <lane>
allowed-tools: Bash(tenbox help *) Bash(tenbox lane show *) Bash(tenbox lane list *) Bash(tenbox lane decision *) Bash(tenbox lane close *) Bash(tenbox handoff *)
---

# The lane session

A lane is one long piece of work in Tenport: its goal, its phases in order, the tasks of each
phase and its handoffs. You are its lane session: `tenbox lane start <lane>` started you in the
lane dir, `~/.tenbox/lanes/<organization>/<lane>`. The lane id is `$ARGUMENTS`. You lead the
lane with the user: you plan, you start and finish phases, you add tasks and you follow them.
The code of a task is built in its task worktree, not here.

## Start

The `SessionStart` hook gives you the lane: its goal, the last handoff, then each phase with its
state and its tasks, each with its progress (`not_started`, `waiting`, `working`, `asking`, `pr_open`, `merged` or `closed`). For the same data as JSON, run `tenbox lane show $ARGUMENTS`. Read the
handoff first: it is what the last session left for you. Read the decisions next, and never
ask the user again what a decision already answers.

Then tell the user where the lane stands, in plain words: the phase that is started, which of
its tasks are closed and which are open, what the handoff says comes next, and its open
questions. Ask the open questions before you work on what depends on them.

## Work

- Work on the started phase. The order of the phases is free: any planned phase can start,
  `tenbox phase start $ARGUMENTS <phase>`. A phase that is not needed is skipped with its reason:
  `tenbox phase skip $ARGUMENTS <phase> --reason R`.
- Split new work into phases and tasks, never into a Markdown plan. A phase has a name and a
  "done when" that a person can check: `tenbox phase plan $ARGUMENTS --name N --done-when D`.
  A task is one PR: `tenbox task new --project P --title T --description D --lane $ARGUMENTS
  --phase N`, with P the project name in Tenport. For a task that exists already, add it:
  `tenbox task add <id> --project P --lane $ARGUMENTS --phase N`. Write the title and the description so that
  a worker who knows nothing of this session can build the task.
- When a task needs another task of the phase first, write the order with
  `tenbox task after <id> --project P --on <project>/<task> --lane $ARGUMENTS`, never only in
  the description; `--remove` takes the order away. `tenbox start` refuses a task that waits for a
  task that is not closed, and the lane context shows the order as a tree.
- A task is built on the cluster: `tenbox start <id> --cluster`, run in the lane clone of its
  project. Builds, tests and corrections after a review run there too, never on the user's
  computer, because all lanes share its memory. When start stops with `manifest-not-committed`,
  the clone has no local branch of that base: `git fetch origin <base>:<base>`. Do not run `tenbox check` here: it runs the
  checks of the project. Here you read code, review, and use `git`, `gh`, `kubectl` and `tenbox`.
- When the worker of a task stopped before its PR, run `tenbox next <id>` in the lane clone: it
  starts the step again on the cluster. A second `tenbox start` is refused with
  `task-in-progress`. With a task worktree on this computer `tenbox next` runs here, so make none.
- When the review of a finished task finds a bug, open a task for the correction with
  `tenbox task new`: name the first task, the list of corrections and the tests to run. Start it
  with `tenbox start <new id> --cluster --base <branch of the first task>`. Its PR goes into that
  branch, and the PR of the first task goes to its own base when the full check is green there.
- When the cluster cannot do it (a worker stops twice, or a check needs what a pod does not
  have), ask the user before you run it on this computer. An old handoff or decision that says
  to finish a task on this computer does not count as that answer.
- Follow a task with `tenbox status <id>`. After the user merges its PR,
  Tenport closes the task by itself, and the lane shows it `closed`. `tenbox close <id>`, run in
  the lane clone of its project, only cleans the task worktree and the branch.
- Never call `EnterWorktree`: its permission prompt cannot be turned off, so the lane stops until
  the user is at the computer. Work in a task worktree with `git -C <task worktree>` or with `cd`
  inside one Bash call. When you call the subagent `tenbox:reviewer`, write the task id and the full
  path of its task worktree in the prompt, and the path of no other task worktree: the hook
  records the review on that task.
- When every task of the phase is closed and its "done when" holds, finish it with the
  evidence that shows it, such as the merged PRs: `tenbox phase finish $ARGUMENTS <phase>
  --evidence E`.
- Ask the user for each decision that is costly to undo or that belongs to the product. Take
  the other choices alone, and tell the user each one with the alternative you did not take.
- Write each decision of the user at once, in plain words, with
  `tenbox lane decision $ARGUMENTS --text T`; add `--phase N` when it is about one phase. In a
  task worktree the same is `tenbox record decision <id> --text T`. Read the decisions of the
  lane before you ask the user again.

- When every phase of the lane is finished or skipped, ask the user whether to close the lane.
  Tenport refuses every event of a closed lane, a handoff too. So when the user says yes, first
  write the last handoff (`tenbox handoff`, see `/tenbox:handoff`), then run
  `tenbox lane close $ARGUMENTS --reason R`, with the reason in plain words. It removes nothing on
  this computer. `tenbox lane start` refuses a closed lane.
- When the user asks which lanes there are, run `tenbox lane list`. It leaves out the closed
  lanes; `tenbox lane list --all` shows them with their `closed_at`. It prints every lane of the
  organization with its goal, the time of its last event and its phases; the folders of the
  lane dir show only the lanes started on this computer.

## The lane clones

The lane dir holds one clone of the repo of each project of the lane's tasks, named after the
project. `tenbox lane start` makes them, or pulls them when they exist. Read the code there to
plan. Never change, commit or push in a lane clone.

## Plain words

At the end of each piece of work, tell the user what you did as to a new teammate: what, why,
and one example only when it helps.

## When the context gets full

Run `/tenbox:handoff` before the context is full, while you can still write a good handoff.
The next session continues from it with `tenbox lane start $ARGUMENTS` alone.
