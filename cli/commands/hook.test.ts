import { afterEach, expect, test } from "bun:test";
import path from "node:path";
import { files } from "../infra/files.ts";
import { git } from "../infra/git.ts";
import { tenbox } from "../test/cli.ts";
import { readEventLog } from "../test/helpers.ts";
import { makeTempProject, type TempProject } from "../test/tempProject.ts";
import { startFakeTenport, TASK_DESCRIPTION, TASK_TITLE, TENPORT_TOKEN } from "../test/tenport.ts";
import { runSessionStartHook, runSubagentStopHook } from "./hook.ts";

const HTTP_OK = 200;
const HTTP_SERVER_ERROR = 500;

let project: TempProject;
let taskWorktree: string;

async function setup(): Promise<void> {
  project = await makeTempProject({ "tenbox.yaml": "project: demo\n" });
  await tenbox(["start", "T-1", "--no-claude", "--no-setup"], project.mainDir);
  taskWorktree = path.join(project.wtRoot, "demo", "T-1");
}

const hookInput = (cwd: string) =>
  JSON.stringify({ session_id: "s-1", source: "startup", cwd, hook_event_name: "SessionStart" });

afterEach(async () => {
  await project.remove();
});

test("session-start writes session.started and prints the folded state with the next step", async () => {
  await setup();
  await tenbox(["record", "intent", "T-1", "--goal", "g", "--behaviour", "b"], taskWorktree);
  await tenbox(["record", "decision", "T-1", "--text", "d"], taskWorktree);
  await files.mkdir(path.join(taskWorktree, "src"));
  const output = await runSessionStartHook(hookInput(path.join(taskWorktree, "src")));
  const logged = await readEventLog(path.join(taskWorktree, ".tenbox"));
  expect(logged.at(-1)).toMatchObject({
    type: "session.started",
    project: "k7f3qa",
    task: "T-1",
    session: "s-1",
    source: "startup",
  });
  expect(output).toEqual({
    hookSpecificOutput: {
      hookEventName: "SessionStart",
      additionalContext: [
        "Task T-1: could not be read from Tenport (failed: no Tenport; set TENPORT_URL and TENPORT_TOKEN); go on without it.",
        "Tenbox task T-1: the folded state of its events.",
        "Intent: g",
        "Behaviours:",
        "- b (no proof yet)",
        "New files: none",
        "Decisions:",
        "- d",
        "Last check: none",
        "Last note: none",
        "Try: not written",
        "Reviews: none",
        'Next step: prove "b", a red test first: tenbox proof T-1 --behaviour B --file F --test T --failure X',
      ].join("\n"),
    },
  });
});

test("session-start joins the events of Tenport", async () => {
  await setup();
  const tenport = startFakeTenport();
  tenport.use();
  tenport.storedEvents.push({
    id: "019a0000-0000-7000-8000-000000000001",
    at: "2026-12-05T10:00:00.000Z",
    type: "note.added",
    project: "k7f3qa",
    task: "T-1",
    text: "written on the cluster",
  });
  const output = await runSessionStartHook(hookInput(taskWorktree));
  tenport.stop();
  expect(JSON.stringify(output)).toContain("Last note: written on the cluster");
  expect(tenport.events()).toMatchObject([{ type: "session.started" }]);
});

test("session-start puts the title and the description of the task from Tenport first", async () => {
  await setup();
  const tenport = startFakeTenport();
  tenport.use();
  const output = await runSessionStartHook(hookInput(taskWorktree));
  tenport.stop();
  const context = output.hookSpecificOutput?.additionalContext ?? "";
  expect(context.split("\n").slice(0, 4)).toEqual([
    `Task T-1: ${TASK_TITLE}`,
    "Description:",
    TASK_DESCRIPTION,
    "Tenbox task T-1: the folded state of its events.",
  ]);
  expect(tenport.requests()).toContainEqual(
    expect.objectContaining({
      method: "GET",
      path: "/tasks/T-1",
      authorization: `Bearer ${TENPORT_TOKEN}`,
    }),
  );
});

test("session-start goes on when Tenport fails to give the task", async () => {
  await setup();
  const tenport = startFakeTenport();
  tenport.use();
  tenport.answerNext(HTTP_OK);
  tenport.answerNext(HTTP_OK);
  tenport.answerNext(HTTP_SERVER_ERROR);
  const output = await runSessionStartHook(hookInput(taskWorktree));
  tenport.stop();
  const context = output.hookSpecificOutput?.additionalContext ?? "";
  expect(context).toStartWith("Task T-1: could not be read from Tenport (failed: GET ");
  expect(context).toContain("HTTP 500");
  expect(context).toContain("Tenbox task T-1: the folded state of its events.");
});

test("session-start outside a task worktree prints {} and writes nothing", async () => {
  await setup();
  const inMain = await runSessionStartHook(hookInput(project.mainDir));
  const outsideGit = await runSessionStartHook(hookInput(project.root));
  expect([inMain, outsideGit]).toEqual([{}, {}]);
  const logged = await readEventLog(path.join(taskWorktree, ".tenbox"));
  expect(logged.map((event) => event?.type)).toEqual(["task.started"]);
});

test("a hook input without session_id, source or cwd is a usage error", async () => {
  await setup();
  await expect(runSessionStartHook('{"source":"startup"}')).rejects.toMatchObject({
    code: "usage",
  });
});

const REVIEW = { items: [{ file: "a.ts", reason: "r" }], new_words: [], findings: [] };
const REVIEW_MESSAGE = `Done.\n\`\`\`json\n${JSON.stringify(REVIEW)}\n\`\`\``;

const stopInput = (cwd: string, agentType = "tenbox:reviewer") =>
  JSON.stringify({
    session_id: "s-1",
    cwd,
    agent_type: agentType,
    hook_event_name: "SubagentStop",
    last_assistant_message: REVIEW_MESSAGE,
  });

const eventTypes = async () => {
  const logged = await readEventLog(path.join(taskWorktree, ".tenbox"));
  return logged.map((event) => event?.type);
};

test("subagent-stop of the reviewer writes review.finished from its last JSON block, at HEAD", async () => {
  await setup();
  const head = await git.run(["rev-parse", "HEAD"], taskWorktree);
  const output = await runSubagentStopHook(stopInput(taskWorktree));
  const logged = await readEventLog(path.join(taskWorktree, ".tenbox"));
  expect(output).toEqual({});
  expect(logged.at(-1)).toMatchObject({
    type: "review.finished",
    project: "k7f3qa",
    task: "T-1",
    ...REVIEW,
    sha: head,
  });
  expect(logged.at(-1)).not.toHaveProperty("text");
});

test("subagent-stop of another subagent, or outside a task worktree, prints {} and writes nothing", async () => {
  await setup();
  const other = await runSubagentStopHook(stopInput(taskWorktree, "general-purpose"));
  const inMain = await runSubagentStopHook(stopInput(project.mainDir));
  const types = await eventTypes();
  expect([other, inMain]).toEqual([{}, {}]);
  expect(types).toEqual(["task.started"]);
});

test("an unknown hook is a usage error", async () => {
  await setup();
  const run = await tenbox(["hook", "stop"], taskWorktree);
  expect([run.exitCode, run.json.code]).toEqual([2, "usage"]);
});
