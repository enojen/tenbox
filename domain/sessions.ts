import { z } from "zod";
import { usageError } from "./errors/usage.ts";
import { type FoldedState, type LastCheck, unprovedBehaviours } from "./events.ts";
import type { TaskId } from "./ids.ts";
import { fillNameTemplate, type Names } from "./manifests.ts";
import { jsons } from "./utils.ts";

export function sessionName(names: Names, id: TaskId): string {
  return fillNameTemplate(names.session, id);
}

const SessionStartInputSchema = z.looseObject({
  session_id: z.string(),
  source: z.string(),
  cwd: z.string(),
});

export type SessionStartInput = z.infer<typeof SessionStartInputSchema>;

export function readSessionStartInput(text: string): SessionStartInput {
  const result = jsons.check(SessionStartInputSchema, text);
  if (!result.ok) throw usageError(`hook input: ${result.issues.join("; ")}`);
  return result.value;
}

export interface TaskState {
  task: TaskId;
  state: FoldedState;
}

export function sessionStartContext(taskState: TaskState): string {
  const { task, state } = taskState;
  return [
    `Tenbox task ${task}: the folded state of its events.`,
    ...intentLines(state),
    ...listLines("Decisions", state.decisions),
    checkLine(state.lastCheck),
    `Last note: ${state.lastNote ?? "none"}`,
    `Try: ${state.tryRecord === null ? "not written" : `no Try: ${state.tryRecord.reason}`}`,
    `Next step: ${workerNextStep(taskState)}`,
  ].join("\n");
}

function intentLines(state: FoldedState): string[] {
  if (state.intent === null) return ["Intent: none"];
  const unproved = new Set(unprovedBehaviours(state));
  const behaviours = state.intent.behaviours.map(
    (behaviour) => `${behaviour} (${unproved.has(behaviour) ? "no proof yet" : "proved"})`,
  );
  return [
    `Intent: ${state.intent.goal}`,
    ...listLines("Behaviours", behaviours),
    ...listLines("New files", state.intent.new_files),
  ];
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

function workerNextStep(taskState: TaskState): string {
  const { task, state } = taskState;
  const [unproved] = unprovedBehaviours(state);
  if (state.intent === null)
    return `write the intent: tenbox record intent ${task} --goal G [--behaviour B]... [--new-file P]...`;
  if (unproved !== undefined)
    return `prove "${unproved}", a red test first: tenbox proof ${task} --behaviour B --file F --test T --failure X`;
  if (state.tryRecord === null) return `write Try: tenbox try write ${task} --none --reason R`;
  if (state.lastNote === null) return `write a note: tenbox record note ${task} --text T`;
  return "every record is written";
}
