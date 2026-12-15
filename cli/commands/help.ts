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
The session runs claude --bg with the Tenbox plugin of this tenbox checkout (--plugin-dir), as the
agent tenbox:worker with --permission-mode auto, and the prompt /tenbox:tenbox <id>.

Flags:
  --base <branch> the branch the task starts from; default the manifest base
  --no-setup      skip the manifest setup command
  --no-claude     do not start the background session
  --force         start even when the task branch is on origin (task-in-progress), and start a
                  task that waits for a task that is not closed (task-waiting); only the user
                  uses it, never a worker or a lane session
  --cluster       start the task on the cluster: no worktree and no session here; writes task.started
                  with runs_on cluster and asks Tenport for a worker agent run (POST /runs)

Output: { ok, task, project, worktree, branch, base, created, setup, agent }
  With --cluster: { ok, task, project, branch, base, run } (run is the name of the run).
  agent.state is started, exists, skipped or unavailable.
  Sends the event task.started, with branch and base, to Tenport.

Example:
  tenbox start TEN-301

Before it makes the worktree, start reads the lanes of your organizations (GET /lanes): a task
whose lane order says it waits for a task that is not closed stops with task-waiting
("task <id> waits for <project>/<task>, which is not closed") and no worktree. This holds with
--cluster too. A task that is not in a lane, or one that started already, is not checked.`,

  check: `Runs the checks of the manifest in the task worktree; a failed check runs once more.

Flags:
  --tier T        fast or full; default fast
  --timeout S     seconds per check, more than 0; default 600

Output: { ok, task, task_worktree, sha, checks, summary, tier }
  Sends the event check.finished { sha, tier, checks } with the raw outcome of each check
  (exit_code of the first run, rerun_exit_code, the end of the output); Tenport judges it, and
  ok and summary are what Tenport wrote: ok is false when a check failed in both runs, the
  summary names each failed and each flaky check. The exit code stays 0.

Example:
  tenbox check TEN-301 --tier full`,

  close: `Cleans up a merged task: stops its session, removes the worktree and the branch.

Flags:
  --force   close a task with uncommitted changes, with no pull request in Tenport or with
            one that is not merged at the branch head; never from inside the task worktree

Output: { ok, task, project, forced, pull, session, worktree, branch, remote_branch }
  Sends the event task.closed to Tenport. The task dir stays.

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

Tenbox adds the task id (inside a task worktree), the project id of tenbox.yaml, the sha of
this tenbox, and from_agent inside a Claude Code session. The text names nothing of the project
it was seen in (repo, owner, project id, tracker ids, people, customers); write "a client
project" instead.

Output: { ok, report, state }; state is new.

Example:
  tenbox report --title "Bug" --why "..." --what "..." --done "..." --evidence "$ tenbox check ..."`,

  record: `Sends a record of the worker agent to Tenport as an event of the task: the intent,
a decision it took alone, or a note.

intent <id>     --goal G, the goal of the task (required); --behaviour B, a behaviour that
                the task adds or changes, repeat it for more; --new-file P, a new file, repeat
                it for more. Writes the event intent.written { goal, behaviours, new_files }.
decision <id>   --text T (required). Writes the event decision.made { text }.
note <id>       --text T (required). Writes the event note.added { text }.

Output: { ok, task, event }; event is the event as sent to Tenport.

Example:
  tenbox record intent TEN-301 --goal "Cancel a booking" --behaviour "a cancelled booking frees its slot"`,

  proof: `Writes the proof of one behaviour of the intent: the test that failed before the change
and passes after it.

Flags:
  --behaviour B   the behaviour, as written in the intent
  --file F        the test file
  --test T        the name of the test
  --failure X     how the test failed before the change
All four are required.

Output: { ok, task, event }; writes the event proof.recorded { behaviour, file, test, failure }.

Example:
  tenbox proof TEN-301 --behaviour "a cancelled booking frees its slot" --file src/bookings.test.ts --test "cancel frees the slot" --failure "expected 1 free slot, got 0"`,

  try: `Try: the running project, called over HTTP by the try agent (agent tenbox:try).

write <id>      --scenario S, once for each scenario: writes try.written { scenarios }
                --none --reason R, both required: writes try.written { none, reason }
                Give one of the two forms, never both (usage, exit 2).
show <id>       Prints what the try agent needs; it needs a gate.passed (else no-gate).
logs <id>       [--since T]: the log lines of the running project (docker compose logs);
                --since takes what docker takes, such as 2m or a timestamp. Writes
                try.logs_read { sha, since, lines, scenario }, scenario the started one.
run <id> -- <command>...
                runs the command in the try directory, prints { ok, task, exit_code, output }
                and exits with its exit code. Writes try.command_run { sha, command,
                exit_code, output, started_at, duration_ms, scenario }. The record of a Try
                with no service to start, where no sidecar records the try agent.
scenario <id> <number> --start
                starts the scenario on the try sidecar (POST <sidecar>/scenario): every
                call, query and log read after it belongs to it. With no sidecar it keeps the
                number in the try directory. Writes no event.
scenario <id> <number>
                [--error E]...: the report of one scenario, 1 for the first. First sends
                the new records of the try sidecar, then writes try.scenario_finished
                { sha, scenario, text, ok, errors }. A scenario with no call, query or log
                read of its own is scenario-without-records and is not written. A sidecar
                that gives no records is try-records; one that does not answer a start or
                a log read is try-sidecar.
done <id>       [--error E]..., only for an error outside every scenario. Needs a report of
                each scenario (else unreported-scenarios). Writes try.finished { sha, ok,
                errors } (once for a sha), after the records left in the try sidecar,
                with the errors of the last report of each
                scenario, runs docker compose -p tenbox-<project>-<id> down, then does what
                tenbox next does.

The try sidecar stands in front of the project: the agent calls the address with curl and sends
SQL to <sidecar>/db, and the sidecar records each call (try.call_made { sha, method, path, body,
status, answer, started_at, duration_ms, scenario }) and each query (try.db_queried { sha, sql,
rows, error, started_at, duration_ms, scenario }), scenario the one started when it started, or
null. A record (also try.logs_read) keeps at most 50 rows or lines
and 64 KiB; a record that was cut has truncated: true. tenbox try logs still prints all of it.

Output of write: { ok, task, event }.
Output of show: { ok, task, worktree, scenarios, address, sidecar, database, guide }; address (null with try.runtime: none) is http://localhost:<port> of
  the first host port that compose.yaml of the last gate.passed publishes; sidecar is the address
  of the try sidecar's own paths (docker compose port); database is the
  try.database of tenbox.yaml ({ service, path }, the path of a SQLite file) or null; guide is
  the text of docs/try.md of the last gate.passed, the Try guide of the project, or null.
Output of logs: { ok, task, lines }.
Output of scenario: { ok, task, event }; with --start { ok, task, scenario }.
Output of done: the output of tenbox next.

With scenarios, the check run builds the image <project>:<sha> after a green full check, and
tenbox next, for the step try, starts the project from compose.yaml with docker compose
-p tenbox-<project>-<id> up -d --wait (the image in place of build, and the try sidecar on the
network of the service that publishes the address) and then the try agent in an
empty temporary directory. compose.yaml may only have the service keys image, build, environment,
ports, healthcheck and depends_on, and a service must publish a host port; else it is
compose-unsupported.

When the manifest has try.runtime: none (a project with no service to start), tenbox next starts
no runtime and no sidecar, the check run builds no image, show prints address and sidecar as null,
and the try agent runs each command of a scenario with tenbox try run, against the task
worktree that its prompt names.

When the manifest has try.code (a list of path globs of the files the running project is built
from), --none is refused with try-needed, before anything is written, if the task changed a file
that matches one of them (committed against the base, uncommitted or untracked); the error names
the files. Write scenarios then.

Example:
  tenbox try write TEN-301 --scenario "list the bookings" --scenario "cancel a booking"
  tenbox try write TEN-301 --none --reason "no HTTP change"
  tenbox try scenario TEN-301 2 --start
  tenbox try run TEN-301 -- git -C <worktree> diff --stat
  tenbox try scenario TEN-301 2 --error "DELETE /bookings/1 answered 500"`,

  task: `Reads a task from the tracker of the project, opens a new one in a phase of a lane, or
adds a task that exists to a phase of a lane, or sets the order of two tasks of a lane, through Tenport. Tenbox never reads the tracker itself: the worker agent reads its task here,
never with gh.

show <id>       GET /tasks/<id>?project=<project id of tenbox.yaml>
new             opens the task in the tracker of the project (POST /tasks?project=), then writes
                lane.task_added; the task id is the id that the tracker gives
add <id>        writes lane.task_added for a task that exists, and opens nothing in the tracker;
                Tenport refuses it when the task is in a lane already, and the error holds
                its reason

after <id>      writes lane.task_after_added: the task <id> waits for the task --on; with --remove
                lane.task_after_removed. Tenport refuses a task that is not in the lane, an order
                that exists already (or none to remove) and a cycle, and the error holds its reason

Flags of new and add:
  --project P       the name of the project in Tenport, in the organization of the lane
  --title T         the title of the task (new only)
  --description D   the description of the task (new only)
  --lane L          the lane id
  --phase N         the phase number; the phase must be planned or started
  --organization O  the organization of the lane; needed when you are in more than one
  --on <project>/<task>  the task that <id> waits for, with the project name (after only)
  --remove          remove the order (after only)

Output: after { ok, task, project, lane, on_project, on_task, removed }; show { ok, task, title, description, url, comments }; new { ok, task, project, lane, phase, url }; add { ok, task, project, lane, phase }
  description is null when the task has none; comments are as Tenport gives them,
  { author, date, body }, oldest first. Without TENPORT_URL and TENPORT_TOKEN it is no-tenport.

Example:
  tenbox task show TEN-301
  tenbox task new --project tenbox --title "Cancel a booking" --description "..." --lane thin-tenbox --phase 2
  tenbox task add TEN-301 --project tenbox --lane thin-tenbox --phase 2
  tenbox task after TEN-302 --project tenbox --on tenbox/TEN-301 --lane thin-tenbox`,

  lane: `Opens a lane in Tenport, starts its session, or prints what it holds. A lane is one long
piece of work: its goal, its phases in order and their tasks, and its last handoff. Tenbox keeps
no lane data.

open <lane>     writes lane.opened and makes the lane dir
                <TENBOX_HOME>/lanes/<organization>/<lane>; the lane id takes a-z, 0-9 and -,
                and Tenport refuses one that exists (HTTP 409)
start <lane>    makes the lane dir when it is missing, clones the repo of each project of the
                lane's tasks into it (the repo of GET /projects, with gh repo clone, as
                <lane dir>/<project name>) or pulls the clone that exists, then starts the lane
                session: claude --bg in the lane dir with the Tenbox plugin, named lane-<lane>,
                with the prompt /tenbox:lane <lane>; a background session in the lane dir is
                kept (exists), so the same command continues a lane after a handoff
show <lane>     reads GET /lanes/<lane> and the lane events; with --text it prints the text that
                the lane SessionStart gives, as plain text and not as JSON (the only command
                whose output is not JSON), for a person to read; a phase with a task order prints
                its tasks as a tree, a task under the tasks it waits for
decision <lane> sends lane.decision_made { text, phase }: a decision of the user about the lane,
                or about one phase with --phase; Tenport refuses a phase that is not planned
close <lane>    sends lane.closed { organization, lane, reason }: the work of the lane is over;
                Tenport refuses it while a phase is planned or started, and the error holds
                its reason; it removes nothing on this computer (the lane dir and its clones
                stay); Tenport refuses every later event of the lane, so write the last
                handoff first
list            reads GET /lanes: every lane of the organization, with no lane argument; it
                leaves out a closed lane unless --all

Flags:
  --goal G          the goal of the lane (open)
  --text            print the lane as plain text (show); with a value T, the decision text (decision)
  --phase N         the phase that the decision is about (decision); without it, the whole lane
  --reason R        why the lane is closed (close)
  --all             list the closed lanes too, each with its closed_at (list)
  --organization O  the organization of the lane; needed when you are in more than one

Output: open { ok, organization, lane, goal, lane_dir }
  close { ok, organization, lane, reason }
  start refuses a closed lane with lane-closed, before it clones or starts anything.
  start { ok, organization, lane, lane_dir, clones, agent }: each clone is
  { project, repo, dir, state } with the state cloned or pulled; agent is { session, state }
  with the state started, exists or unavailable.
  decision { ok, organization, lane, text, phase }: phase only when given.
  show { ok, organization, lane, goal, opened_at, closed_at, close_reason, phases, decisions, handoff, projects }:
  closed_at and close_reason are null while the lane is open; each phase is
  { phase, name, done_when, state, evidence, tasks }, each task { project, task, state };
  each decision is { at, text, level, phase, project, task } with the level lane, phase or task,
  oldest first; handoff is the last one, or null; projects is the list of { id, name, repo } of
  the projects of the lane's tasks.
  list { ok, organization, lanes }: each lane is { lane, goal, opened_at, last_event_at, closed_at,
  close_reason, phases },
  the newest opened first, each phase { phase, name, state }; no tasks and no handoff.

Example:
  tenbox lane open thin-tenbox --goal "Tenbox gets thin: the tracker moves to Tenport"
  tenbox lane start thin-tenbox
  tenbox lane show thin-tenbox
  tenbox lane show thin-tenbox --text
  tenbox lane decision thin-tenbox --text "The order of phases is free" --phase 7
  tenbox lane close thin-tenbox --reason "All the work is merged"
  tenbox lane list
  tenbox lane list --all`,

  phase: `Plans, starts, finishes or skips a phase of a lane. A phase is one part of a lane, in order.

plan <lane>            adds the next phase: POST /lanes/{lane}/phases; Tenport gives the number
start <lane> <phase>   lane.phase_started; Tenport refuses a phase that is not planned
finish <lane> <phase>  lane.phase_finished; Tenport refuses a phase that is not started, or
                       one with a task that is not closed
skip <lane> <phase>    lane.phase_skipped; a phase that is not needed, with the reason; Tenport
                       refuses a phase that is finished

Flags:
  --name N          the name of the phase (plan)
  --done-when D     when the phase is done (plan)
  --evidence E      what shows that the phase is done (finish)
  --reason R        why the phase is not needed (skip)
  --organization O  the organization of the lane; needed when you are in more than one

Output: plan { ok, lane, phase, name, done_when }; start, finish and skip { ok, lane, phase, state }
  A refusal of Tenport is the error code http with its reason.

Example:
  tenbox phase plan thin-tenbox --name "Delete the old flow" --done-when "No old command is left"
  tenbox phase finish thin-tenbox 1 --evidence "PR #12 is merged"
  tenbox phase skip thin-tenbox 2 --reason "The work moved to another lane"`,

  handoff: `Writes the handoff of the lane of the current directory, the lane dir: what the session did and
what comes next, for the session that continues. The lane dir names the organization and the
lane, so it needs no --organization.

Flags:
  --summary S       what the session did, in plain words
  --next N          what comes next
  --trap T          a trap for the next session; one flag per trap
  --question Q      an open question for the user; one flag per question

Output: { ok, lane, handoff: { summary, next, traps, open_questions } }
  Outside a lane dir it is not-in-lane-dir.

Example:
  tenbox handoff --summary "Phase 1 is done" --next "Plan phase 2" --trap "Tenport is not deployed"`,

  pr: `Opens the PR of the task through Tenport, or updates the open one. Run it after tenbox done:
it needs a clean task worktree and a gate.passed event at HEAD.

Flags:
  --ready         a new PR is ready for review, and an open draft becomes ready; default draft

The description has the sections Intent, Decisions, Proofs, New words, Try and Review, from the
events of the task; Tenport adds Checks.

Output: { ok, task, state, pr: { number, url, draft } }; state is created or updated.
  A dirty task worktree is dirty-worktree; no gate.passed at HEAD is no-gate.

Example:
  tenbox pr TEN-301 --ready`,

  done: `The gate: checks that the work of the task is ready for its PR, pushes the branch, writes
the event gate.passed { sha } (sha the HEAD), then runs tenbox next.

It refuses with gate-refused, and details.missing lists what is missing:
  proof           a behaviour of the intent has no proof
  clean-worktree  the task worktree has uncommitted changes
  fast-check      the last fast check is not green or not at HEAD
  review          no review.finished since the last gate.passed
  try             no Try record (scenarios, or none with a reason)
A missing intent or note is a warning on stderr only.

Output: the output of tenbox next.

Example:
  tenbox done TEN-301`,

  next: `Starts the next step of the task, decided from its events, and prints it.

  worker          no gate.passed yet, the full check of the last gate.passed is red, its first Try run
                  is red, or a runtime.failed exists for it: a worker agent
  check           a gate.passed with no full check.finished for its sha: the check run; only
                  when the manifest has a full check, else the gate leads to pr-worker
  try             the full check of the last gate.passed is green, the last try.written has
                  scenarios, fewer than two try.finished exist and no try.finished or
                  runtime.failed for this sha: the project and the try agent
  pr-worker       the full check of the last gate.passed is green (and no Try is due) and no
                  pr.opened came after it: the worker agent that opens the PR
  none            the PR is open; no session starts

A worker or pr-worker step starts a new background session (claude --bg with
/tenbox:tenbox <id>, as tenbox start). With a background session of the task running (a worker
in the task worktree or the try agent) a worker, pr-worker or try step starts nothing and
answers state exists. A check step starts
tenbox check-run <id> --sha <sha> as a background process that outlives this command, with its
output in <task dir>/check-run-<sha>.log, and returns at once. A try step starts the project
(docker compose up) and the try agent (claude --bg, agent tenbox:try, session <session name>-try)
and returns at once; see tenbox help try. When the project or the try agent cannot start
(compose-unsupported, docker, claude), it writes runtime.failed { sha, reason }, runs
docker compose down and starts a worker.

On a task that runs on the cluster (its task.started has runs_on cluster, read from Tenport;
no task worktree is needed) it asks Tenport for the run of the step instead of
starting a process: worker and pr-worker a worker agent run, check a check run with the sha of the
last gate.passed and build_image true when the last try.written has scenarios, try nothing (a note
says that the task waits), none nothing.

Output: { ok, task, step, agent: { session, state }, run? }; agent.state is started, exists,
skipped (step none or check, or a task on the cluster) or unavailable; run is the name of the run
that Tenport started.

Example:
  tenbox next TEN-301`,

  "check-run": `Runs the full tier on a clean clone of one pushed sha. It clones the project at
that sha into a new temporary directory (no untracked files, no node_modules of the task
worktree), runs the manifest setup there, runs the full checks there as tenbox check does,
writes the event check.finished { tier: full, sha, checks } as tenbox check does, removes the clone
and then does what tenbox next does. When Tenport judges the full checks green and the last
try.written has scenarios, it then runs docker build -t <project>:<sha> . in the clone. A failure
of the clone, of the setup or of the build writes a red check.finished { ok: false, summary } with
the reason in summary; after a failed build it follows the green one, and the last one counts. tenbox done and tenbox next start it in the background for the
step check, with its output in <task dir>/check-run-<sha>.log.

Flags:
  --sha S         the commit to check, the sha of the last gate.passed

Output: the output of tenbox next.

Example:
  tenbox check-run TEN-301 --sha 4b825dc642cb6eb9a060e54bf8d69288fbee4904`,

  status: `Prints where the task stands: the next step, what the gate still misses, the
open decision card and the text that the session-start hook gives a session. Run it in the
task worktree. It writes nothing.

Output: { ok, task, step, missing, card, context, events }; step is worker, check, try, pr-worker or none (as
tenbox next); missing lists the gaps of the gate (intent, proof, clean-worktree, fast-check,
review, try, note; see tenbox done); card is the open decision card { card, question, options } or null; context
is the same text as the additionalContext of tenbox hook session-start. It has a line
"Running sessions" with the sessions that started and did not stop; an idle background session
never stops, so the line can name a session that is idle. events are the events of the task as
Tenport gives them, oldest first; the reviewer reads the base, the intent, the proofs and the
decisions there.

Example:
  tenbox status TEN-301`,

  ask: `Asks the user a decision card and waits for the answer. Use it only when the task leaves
a choice open that changes the result, never for what the task already says. Writes the event
card.opened { card, question, options } (card is the id of that event), then follows the events
of the task in Tenport until a card.answered for the card comes.

Flags:
  --question Q    the question; required
  --option O      one answer to offer; repeat it for more
  --timeout <s>   seconds to wait, more than 0; default 1800

Output: { ok, task, card, answer }.
  With no answer in time it writes the event card.expired { card, seconds } and
  fails with card-unanswered; then stop.

Example:
  tenbox ask TEN-301 --question "Keep the old flag?" --option keep --option remove`,

  answer: `Answers the open decision card of the task. Writes the event card.answered { card, answer }
for the card that has no answer yet; an expired card (card.expired) has none, so it can still be
answered; the next worker finds it in its context as an answered card. Then it starts the next step
as tenbox next does (a worker, the check run, the Try or the PR worker), unless a session of the
task is busy (claude agents: an idle session does not count); a worker that waits in tenbox ask
goes on by itself.

Flags:
  --text A        the answer; required

Output: { ok, task, card, agent: { session, state } }; agent.state is started, exists, skipped
(the step is none or check) or unavailable. With no open card it fails with no-card.

Example:
  tenbox answer TEN-301 --text keep`,

  hook: `The Claude Code hooks of Tenbox. Each reads the hook input as JSON on stdin.

session-start   writes the event session.started { session, source } from the session_id and
                source of the input, and prints the title and the description of the task
                (from Tenport, as tenbox task show), the folded state of the task's events and
                the next step in hookSpecificOutput.additionalContext. When the task cannot
                be read, the text says so and the hook goes on. In a lane dir it writes
                nothing and prints the lane as tenbox lane show reads it: the goal, the last
                handoff (a closed lane has a line "Closed on <date>: <reason>" under the goal), then each phase with its tasks, then the decisions; when the lane cannot be read, one
                line says why. Elsewhere outside a task worktree (the cwd of the input) it
                prints {} and writes nothing.
session-end     writes the event session.stopped { session, reason } from the session_id and
                reason of the SessionEnd input. Outside a task worktree, and on its own
                errors, it prints {} and writes nothing; it never fails the session.
subagent-stop   for the subagent tenbox:reviewer (agent_type of the input): writes the event
                review.finished { message, sha, agent } (sha the HEAD, agent the agent_id),
                message the report as it is: the message of the last SubagentHandback call in
                agent_transcript_path, else the last text there, else last_assistant_message.
                Tenport reads its last JSON block. Prints {}. Another subagent, or a cwd outside a task
                worktree, writes nothing.
stop            goes on with the chain when the worker that passed the gate ends its turn: it
                does what tenbox next does, without counting its own session as running. It
                does nothing unless background_tasks is empty, the cwd is inside a task
                worktree, the last gate.passed is later than the session.started of this
                session, and the step is worker, pr-worker or try. Prints {}; on its own
                errors it logs to stderr and exits 0.
pre-tool-use    for the Bash tool: denies a command line that runs git stash when the cwd
                is inside a task worktree, with a reason that says how to undo a change with
                git add -A, git diff --cached and git apply -R --index. Text in quotes does
                not count. Else, and on its own errors, prints {}.

Output: { hookSpecificOutput: { hookEventName: "SessionStart", additionalContext } },
{ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny",
permissionDecisionReason } } or {}

Example:
  echo '{"session_id":"s1","source":"startup","cwd":"'$PWD'"}' | tenbox hook session-start
  echo '{"session_id":"s1","reason":"other","cwd":"'$PWD'"}' | tenbox hook session-end
  echo '{"cwd":"'$PWD'","agent_type":"tenbox:reviewer","last_assistant_message":"..."}' | tenbox hook subagent-stop
  echo '{"cwd":"'$PWD'","tool_input":{"command":"git stash"}}' | tenbox hook pre-tool-use
  echo '{"session_id":"s1","cwd":"'$PWD'","background_tasks":[]}' | tenbox hook stop`,
};

export type CommandName = keyof typeof COMMAND_TEXTS;

export function commandHelp(request: HelpRequest): CommandHelp {
  const { name, usage } = request;
  return { ok: true, command: name, usage, help: `${usage}\n\n${COMMAND_TEXTS[name]}` };
}
