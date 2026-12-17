import { z } from "zod";
import type { FailedState } from "./errors/index.ts";
import { usageError } from "./errors/usage.ts";
import {
  type Card,
  type FoldedTask,
  GATE_GAP,
  isNextStep,
  type LastCheck,
  NEXT_STEP,
  reviewItemLine,
  type TaskState,
  type TryFailure,
} from "./events.ts";
import type { LaneId, TaskId } from "./ids.ts";
import type { Handoff, Lane, LaneDecision, LaneTask, Phase } from "./lanes.ts";
import { fillNameTemplate, type Names } from "./manifests.ts";
import { jsons } from "./utils.ts";

export const PLUGIN_AGENT = {
  worker: "tenbox:worker",
  reviewer: "tenbox:reviewer",
  try: "tenbox:try",
} as const;

export const WORKER_PROMPT_COMMAND = "/tenbox:tenbox";

export const LANE_PROMPT_COMMAND = "/tenbox:lane";

const LANE_SESSION_PREFIX = "lane-";
const DATE_LENGTH = "2026-12-13".length;

export function laneSessionName(lane: LaneId): string {
  return `${LANE_SESSION_PREFIX}${lane}`;
}

export function sessionName(names: Names, id: TaskId): string {
  return fillNameTemplate(names.session, id);
}

export function trySessionName(names: Names, id: TaskId): string {
  return `${sessionName(names, id)}-try`;
}

export interface TryPromptInput {
  task: TaskId;
  address: string | null;
  taskWorktree: string;
}

export function tryPrompt(input: TryPromptInput): string {
  const { task, address, taskWorktree } = input;
  if (address === null)
    return `Try task ${task}: no project runs, its code is the task worktree ${taskWorktree}. Run \`tenbox try show ${task}\` first.`;
  return `Try the running project of task ${task} at ${address}. Run \`tenbox try show ${task}\` first.`;
}

const SessionStartInputSchema = z.looseObject({
  session_id: z.string(),
  source: z.string(),
  cwd: z.string(),
});

export type SessionStartInput = z.infer<typeof SessionStartInputSchema>;

export function readSessionStartInput(text: string): SessionStartInput {
  return readHookInput(SessionStartInputSchema, text);
}

const SessionEndInputSchema = z.looseObject({
  session_id: z.string(),
  reason: z.string(),
  cwd: z.string(),
});

export type SessionEndInput = z.infer<typeof SessionEndInputSchema>;

export function readSessionEndInput(text: string): SessionEndInput {
  return readHookInput(SessionEndInputSchema, text);
}

const StopInputSchema = z.looseObject({
  session_id: z.string(),
  cwd: z.string(),
  background_tasks: z.array(z.unknown()).exactOptional(),
});

export type StopInput = z.infer<typeof StopInputSchema>;

export function readStopInput(text: string): StopInput {
  return readHookInput(StopInputSchema, text);
}

const SubagentStopInputSchema = z.looseObject({
  cwd: z.string(),
  agent_id: z.string().exactOptional(),
  agent_type: z.string().exactOptional(),
  agent_transcript_path: z.string().exactOptional(),
  last_assistant_message: z.string().exactOptional(),
});

export type SubagentStopInput = z.infer<typeof SubagentStopInputSchema>;

export function readSubagentStopInput(text: string): SubagentStopInput {
  return readHookInput(SubagentStopInputSchema, text);
}

const PreToolUseInputSchema = z.looseObject({
  cwd: z.string(),
  tool_input: z.looseObject({ command: z.string() }),
});

export type PreToolUseInput = z.infer<typeof PreToolUseInputSchema>;

export function readPreToolUseInput(text: string): PreToolUseInput {
  return readHookInput(PreToolUseInputSchema, text);
}

export const GIT_STASH_DENIED =
  "Do not use git stash in a task worktree: every worktree of the repository shares one stash stack. To undo a change for a moment, save it with `git add -A && git diff --cached > <file>`, undo it with `git apply -R --index <file>`, then put it back with `git apply --index <file>`.";

const QUOTED_TEXT = /"[^"]*"|'[^']*'/g;
const COMMAND_SEPARATOR = /&&|\|\||[;|&\n()]/;
const ENV_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
const GIT_OPTIONS_WITH_VALUE = ["-C", "-c"];

export function runsGitStash(command: string): boolean {
  return command.replace(QUOTED_TEXT, '""').split(COMMAND_SEPARATOR).some(isGitStash);
}

function isGitStash(segment: string): boolean {
  const words = segment.trim().split(/\s+/);
  const [program, ...args] = words.slice(words.findIndex((word) => !ENV_ASSIGNMENT.test(word)));
  return program === "git" && gitSubcommand(args) === "stash";
}

function gitSubcommand(args: string[]): string | undefined {
  return args.find(
    (arg, at) => !arg.startsWith("-") && !GIT_OPTIONS_WITH_VALUE.includes(args[at - 1] ?? ""),
  );
}

function readHookInput<T>(schema: z.ZodType<T>, text: string): T {
  const result = jsons.check(schema, text);
  if (!result.ok) throw usageError(`hook input: ${result.issues.join("; ")}`);
  return result.value;
}

interface TaskText {
  title: string;
  description: string | null;
}

export type TaskTextState = TaskText | FailedState;

export interface TaskContext {
  task: TaskId;
  taskText: TaskTextState;
  folded: FoldedTask;
}

export function sessionStartContext(context: TaskContext): string {
  const { task, taskText, folded } = context;
  const { state } = folded;
  return [
    ...taskTextLines(task, taskText),
    `Tenbox task ${task}: the folded state of its events.`,
    ...intentLines(folded),
    ...listLines("Decisions", state.decisions),
    checkLine(state.last_check),
    `Last note: ${state.last_note ?? "none"}`,
    tryLine(state),
    ...tryOutcomeLines(state),
    ...reviewLines(state),
    runningSessionsLine(state.running_sessions),
    ...cardLines(folded),
    `Next step: ${workerNextStep(context)}`,
  ].join("\n");
}

function tryLine(state: TaskState): string {
  const { try_record } = state;
  if (try_record === null) return "Try: not written";
  if (!("scenarios" in try_record)) return `Try: no Try: ${try_record.reason}`;
  const count = `${try_record.scenarios.length} scenarios`;
  const last = state.try_runs.at(-1);
  if (last === undefined) return `Try: ${count}, no Try run yet`;
  const result = last.ok ? "green" : `failed with ${last.errors.length} errors`;
  return `Try: ${count}, last run ${result}`;
}

function tryOutcomeLines(state: TaskState): string[] {
  const runs = state.try_runs.flatMap((run) => [
    `Try run at ${run.sha}: ${run.ok ? "green" : "failed"}`,
    ...run.errors.map((error) => `- ${error}`),
  ]);
  const failures = state.runtime_failures.map(
    (failure) => `Runtime failed at ${failure.sha}: ${failure.reason}`,
  );
  return [...runs, ...failures];
}

function taskTextLines(task: TaskId, taskText: TaskTextState): string[] {
  if (typeof taskText === "string")
    return [`Task ${task}: could not be read from Tenport (${taskText}); go on without it.`];
  const { title, description } = taskText;
  const descriptionLines =
    description === null ? ["Description: none"] : ["Description:", description];
  return [`Task ${task}: ${title}`, ...descriptionLines];
}

function intentLines(folded: FoldedTask): string[] {
  const { intent } = folded.state;
  if (intent === null) return ["Intent: none"];
  const unproved = new Set(folded.unproved);
  const behaviours = intent.behaviours.map(
    (behaviour) => `${behaviour} (${unproved.has(behaviour) ? "no proof yet" : "proved"})`,
  );
  return [
    `Intent: ${intent.goal}`,
    ...listLines("Behaviours", behaviours),
    ...listLines("New files", intent.new_files),
  ];
}

function reviewLines(state: TaskState): string[] {
  const { reviews } = state;
  const last = reviews.at(-1);
  if (last === undefined) return ["Reviews: none"];
  return [
    `Reviews: ${reviews.length}`,
    ...listLines("Open items of the last review", last.items.map(reviewItemLine)),
  ];
}

function runningSessionsLine(sessions: string[]): string {
  return `Running sessions: ${sessions.length === 0 ? "none" : sessions.join(", ")}`;
}

function cardLines(folded: FoldedTask): string[] {
  const answered = folded.state.cards.flatMap(answeredCardLine);
  const open = folded.card;
  if (open === null) return answered;
  return [...answered, `Open card ${open.card}: ${open.question}${optionsText(open.options)}`];
}

function answeredCardLine(card: Card): string[] {
  if (card.answer === null || card.answer === undefined) return [];
  return [`Answered card ${card.card}: ${card.question} Answer: ${card.answer}`];
}

function optionsText(options: string[]): string {
  return options.length === 0 ? "" : ` (options: ${options.join(" | ")})`;
}

function listLines(title: string, items: string[]): string[] {
  if (items.length === 0) return [`${title}: none`];
  return [`${title}:`, ...items.map((item) => `- ${item}`)];
}

function checkLine(check: LastCheck | null): string {
  if (check === null) return "Last check: none";
  const result = check.ok ? "ok" : "failed";
  return `Last check: ${check.tier} at ${check.sha}, ${result}: ${check.summary}`;
}

function workerNextStep(context: TaskContext): string {
  const { task, folded } = context;
  if (folded.card !== null) return "none: a decision card is open and waits for an answer";
  const { step, sha } = folded;
  if (!isNextStep(step))
    return `this Tenbox does not know the step "${step}": update Tenbox, then run: tenbox next ${task}`;
  if (step === NEXT_STEP.check)
    return `wait for the full check on a clean clone of ${sha}: tenbox next ${task} starts it again`;
  if (step === NEXT_STEP.try)
    return `wait for the Try on ${sha}: tenbox next ${task} starts it again`;
  if (step === NEXT_STEP.pullRequestWorker) return `open the PR: tenbox pr ${task}`;
  if (step === NEXT_STEP.none) return "none: the PR is open and waits for the user";
  return workerStep(context);
}

function workerStep(context: TaskContext): string {
  const { task, folded } = context;
  if (folded.failed_full_check !== null) return failedFullCheckStep(folded.failed_full_check);
  if (folded.try_failure !== null) return failedTryStep({ task, failure: folded.try_failure });
  const [gap] = folded.gaps;
  if (gap === undefined) return `pass the gate: tenbox done ${task}`;
  return gapStep(context, gap);
}

interface FailedTry {
  task: TaskId;
  failure: TryFailure;
}

function failedTryStep(failedTry: FailedTry): string {
  const { task, failure } = failedTry;
  if ("errors" in failure)
    return `the Try run failed: ${failure.errors.join("; ")}. Fix the code: commit, then pass the gate again with tenbox done ${task}. Or fix the scenarios: tenbox try write ${task} --scenario S..., then tenbox next ${task} runs a new Try on the same sha`;
  return `the project runtime could not start (${failure.reason}): fix it when the cause is in the project, for example compose.yaml, then pass the gate again; else ask the user: tenbox ask ${task} --question Q, for example when Docker is not running`;
}

function failedFullCheckStep(failed: LastCheck): string {
  const head = `fix the failed full check at ${failed.sha} first: ${failed.summary}`;
  return failed.output === undefined || failed.output === null ? head : `${head}\n${failed.output}`;
}

function gapStep(context: TaskContext, gap: string): string {
  const { task, folded } = context;
  const [unproved] = folded.unproved;
  const steps: Record<string, string> = {
    [GATE_GAP.intent]: `write the intent: tenbox record intent ${task} --goal G [--behaviour B]... [--new-file P]...`,
    [GATE_GAP.proof]: `prove "${unproved}", a red test first: tenbox proof ${task} --behaviour B --file F --test T --failure X`,
    [GATE_GAP.cleanWorktree]: "commit the changes: the gate needs a clean task worktree",
    [GATE_GAP.fastCheck]: `run the fast checks at HEAD until they pass: tenbox check ${task}`,
    [GATE_GAP.review]: `review the diff with the reviewer subagent ${PLUGIN_AGENT.reviewer}`,
    [GATE_GAP.try]: `write Try: tenbox try write ${task} --scenario S... | --none --reason R`,
    [GATE_GAP.note]: `write a note: tenbox record note ${task} --text T`,
  };
  return steps[gap] ?? gap;
}

export function laneSessionContext(lane: Lane): string {
  return [
    `Tenbox lane ${lane.id}: ${lane.goal}`,
    ...closedLines(lane),
    ...handoffLines(lane.handoff),
    "Phases:",
    ...lane.phases.flatMap(phaseLines),
    ...decisionLines(lane.decisions),
  ].join("\n");
}

function closedLines(lane: Lane): string[] {
  if (lane.closed_at === undefined || lane.closed_at === null) return [];
  return [`Closed on ${lane.closed_at.slice(0, DATE_LENGTH)}: ${lane.close_reason ?? ""}`];
}

function decisionLevel(decision: LaneDecision): string {
  if (decision.level === "phase") return `phase ${decision.phase}`;
  if (decision.level === "task") return `task ${decision.task}`;
  return decision.level;
}

function decisionLines(decisions: LaneDecision[]): string[] {
  if (decisions.length === 0) return [];
  return ["Decisions:", ...decisions.map((one) => `- ${decisionLevel(one)}: ${one.text}`)];
}

export function laneUnreadContext(lane: LaneId, reason: string): string {
  return `Tenbox lane ${lane}: the lane could not be read from Tenport: ${reason}`;
}

function handoffLines(handoff: Handoff | null): string[] {
  if (handoff === null) return ["Last handoff: none"];
  return [
    "Last handoff:",
    `Summary: ${handoff.summary}`,
    `Next: ${handoff.next}`,
    ...listLines("Traps", handoff.traps),
    ...listLines("Open questions", handoff.open_questions),
  ];
}

function taskLine(task: LaneTask): string {
  const line = `${task.project_name}/${task.task} ${task.progress}`;
  return task.title ? `${line}: ${task.title}` : line;
}

const TREE_INDENT = "  ";

function waitsFor(task: LaneTask, waited: LaneTask): boolean {
  return task.after.some((after) => after.project === waited.project && after.task === waited.task);
}

function taskTreeLines(tasks: LaneTask[]): string[] {
  const roots = tasks.filter((task) => !tasks.some((other) => waitsFor(task, other)));
  return roots.flatMap((root) => taskBranchLines({ tasks, task: root, depth: 0 }));
}

interface TaskBranch {
  tasks: LaneTask[];
  task: LaneTask;
  depth: number;
}

function taskBranchLines(branch: TaskBranch): string[] {
  const { tasks, task, depth } = branch;
  const waiting = tasks.filter((other) => waitsFor(other, task));
  return [
    `   ${TREE_INDENT.repeat(depth)}- ${taskLine(task)}`,
    ...waiting.flatMap((other) => taskBranchLines({ tasks, task: other, depth: depth + 1 })),
  ];
}

function taskLines(tasks: LaneTask[]): string[] {
  if (tasks.length === 0) return ["   Tasks: none"];
  if (tasks.every((task) => task.after.length === 0))
    return [`   Tasks: ${tasks.map(taskLine).join(", ")}`];
  return ["   Tasks:", ...taskTreeLines(tasks)];
}

function phaseLines(phase: Phase): string[] {
  const evidence = phase.evidence === null ? "" : ` Evidence: ${phase.evidence}`;
  const skipped = phase.skip_reason ? ` Skipped: ${phase.skip_reason}` : "";
  return [
    `${phase.phase}. ${phase.name} (${phase.state}): done when ${phase.done_when}${evidence}${skipped}`,
    ...taskLines(phase.tasks),
  ];
}
