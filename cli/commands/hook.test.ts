import { afterEach, expect, test } from "bun:test";
import path from "node:path";
import { foldEvents } from "../../domain/events.ts";
import { GIT_STASH_DENIED } from "../../domain/sessions.ts";
import { files } from "../infra/files.ts";
import { git } from "../infra/git.ts";
import { tenbox } from "../test/cli.ts";
import { readEventLog } from "../test/helpers.ts";
import { makeTempProject, type TempProject } from "../test/tempProject.ts";
import { startFakeTenport, TASK_DESCRIPTION, TASK_TITLE, TENPORT_TOKEN } from "../test/tenport.ts";
import {
  runPreToolUseHook,
  runSessionEndHook,
  runSessionStartHook,
  runSubagentStopHook,
} from "./hook.ts";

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
        "Running sessions: s-1",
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
  const run = await tenbox(["hook", "pre-compact"], taskWorktree);
  expect([run.exitCode, run.json.code]).toEqual([2, "usage"]);
});

const TRANSCRIPTS = path.join(import.meta.dir, "../infra/claude/fixtures/claude-2.1.337");
const TEXT_THEN_HANDBACK = path.join(TRANSCRIPTS, "reviewer-text-then-handback.jsonl");
const HANDBACK_ONLY = path.join(TRANSCRIPTS, "reviewer-handback-only.jsonl");
const LINES_UP_TO_THE_TEXT = 3;

interface ReviewerStop {
  agent: string;
  transcript: string;
  lastMessage?: string;
}

const reviewerStopInput = (stop: ReviewerStop) =>
  JSON.stringify({
    cwd: taskWorktree,
    agent_id: stop.agent,
    agent_type: "tenbox:reviewer",
    agent_transcript_path: stop.transcript,
    hook_event_name: "SubagentStop",
    stop_hook_active: false,
    ...(stop.lastMessage === undefined ? {} : { last_assistant_message: stop.lastMessage }),
  });

const writeTranscript = async (name: string, text: string) => {
  const file = path.join(project.root, name);
  await files.write(file, text);
  return file;
};

const foldedReviews = async () => {
  const logged = await readEventLog(path.join(taskWorktree, ".tenbox"));
  return foldEvents(logged.filter((event) => event !== undefined)).reviews;
};

test("a reviewer that stops after its text and again after SubagentHandback gives one review with its JSON report", async () => {
  await setup();
  const full = await files.read(TEXT_THEN_HANDBACK);
  const lines = (full ?? "").split("\n").slice(0, LINES_UP_TO_THE_TEXT);
  const atFirstStop = await writeTranscript("first-stop.jsonl", `${lines.join("\n")}\n`);
  const agent = "ad8808365a8fc33cf";
  const lastMessage = `The diff looks correct and I have no items.\n\n\`\`\`json\n${JSON.stringify({ items: [], new_words: [], findings: [] }, null, 2)}\n\`\`\``;
  await runSubagentStopHook(reviewerStopInput({ agent, transcript: atFirstStop, lastMessage }));
  await runSubagentStopHook(
    reviewerStopInput({ agent, transcript: TEXT_THEN_HANDBACK, lastMessage: "" }),
  );
  const reviews = await foldedReviews();
  expect(reviews).toHaveLength(1);
  expect(reviews[0]).toMatchObject({ items: [], new_words: [], findings: [], agent });
  expect(reviews[0]).not.toHaveProperty("text");
});

test("a background reviewer that only calls SubagentHandback gives its JSON report, without last_assistant_message", async () => {
  await setup();
  const agent = "a522c012aa45229cf";
  await runSubagentStopHook(reviewerStopInput({ agent, transcript: HANDBACK_ONLY }));
  const reviews = await foldedReviews();
  expect(reviews).toEqual([
    {
      items: [{ file: "a.ts", reason: "a stays 1" }],
      new_words: [],
      findings: [],
      sha: expect.any(String),
      agent,
    },
  ]);
});

test("a reviewer transcript without a JSON block gives one review with its last text", async () => {
  await setup();
  const line = {
    type: "assistant",
    message: { role: "assistant", content: [{ type: "text", text: "No bugs." }] },
  };
  const transcript = await writeTranscript("no-block.jsonl", `${JSON.stringify(line)}\n`);
  const agent = "a1";
  await runSubagentStopHook(reviewerStopInput({ agent, transcript }));
  await runSubagentStopHook(reviewerStopInput({ agent, transcript }));
  const reviews = await foldedReviews();
  expect(reviews).toHaveLength(1);
  expect(reviews[0]).toMatchObject({ items: [], text: "No bugs.", agent });
});

test("a reviewer transcript that cannot be read gives the review of last_assistant_message", async () => {
  await setup();
  const transcript = path.join(project.root, "missing.jsonl");
  await runSubagentStopHook(
    reviewerStopInput({ agent: "a1", transcript, lastMessage: REVIEW_MESSAGE }),
  );
  const reviews = await foldedReviews();
  expect(reviews).toEqual([{ ...REVIEW, sha: expect.any(String), agent: "a1" }]);
});

const bashInput = (cwd: string, command: string) =>
  JSON.stringify({
    session_id: "s-1",
    cwd,
    hook_event_name: "PreToolUse",
    tool_name: "Bash",
    tool_input: { command },
  });

test("pre-tool-use denies git stash in a task worktree, also inside a longer command line", async () => {
  await setup();
  for (const command of [
    "git stash",
    "git add -A && git stash list",
    "ls; git -C . stash pop",
    "FOO=1 git stash",
    'echo "x" | git stash',
  ]) {
    const output = await runPreToolUseHook(bashInput(taskWorktree, command));
    expect(output).toEqual({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason: expect.stringContaining("git apply -R --index <file>"),
      },
    });
  }
});

test("pre-tool-use allows other commands, git stash outside a task worktree, and a broken input", async () => {
  await setup();
  const outputs = await Promise.all([
    runPreToolUseHook(bashInput(taskWorktree, "git status && git log --grep stash")),
    runPreToolUseHook(bashInput(taskWorktree, 'grep "git stash" README.md')),
    runPreToolUseHook(bashInput(taskWorktree, "echo git stash")),
    runPreToolUseHook(bashInput(taskWorktree, 'echo "a; git stash list" && git status')),
    runPreToolUseHook(bashInput(project.mainDir, "git stash")),
    runPreToolUseHook(bashInput(project.root, "git stash")),
    runPreToolUseHook("{not json"),
    runPreToolUseHook(JSON.stringify({ cwd: taskWorktree, tool_name: "Bash" })),
  ]);
  expect(outputs).toEqual([{}, {}, {}, {}, {}, {}, {}, {}]);
});

const readBoth = (first: string, second: string) =>
  Promise.all([files.read(first), files.read(second)]);

test("the undo way of the deny reason saves, undoes and puts back a changed and a new file", async () => {
  await setup();
  const changed = path.join(taskWorktree, "tenbox.yaml");
  const added = path.join(taskWorktree, "new.ts");
  const patch = path.join(project.root, "undo.patch");
  const original = await files.read(changed);
  await files.write(changed, "project: demo\nchanged: true\n");
  await files.write(added, "export const a = 1;\n");
  await git.run(["add", "-A"], taskWorktree);
  const diff = await git.run(["diff", "--cached"], taskWorktree);
  await files.write(patch, `${diff}\n`);
  await git.run(["apply", "-R", "--index", patch], taskWorktree);
  const afterUndo = await readBoth(changed, added);
  const statusAfterUndo = await git.run(["status", "--porcelain"], taskWorktree);
  await git.run(["apply", "--index", patch], taskWorktree);
  const afterPutBack = await readBoth(changed, added);
  expect(afterUndo).toEqual([original, null]);
  expect(statusAfterUndo).toBe("");
  expect(afterPutBack).toEqual(["project: demo\nchanged: true\n", "export const a = 1;\n"]);
  expect(GIT_STASH_DENIED).toContain(
    "`git add -A && git diff --cached > <file>`, undo it with `git apply -R --index <file>`, then put it back with `git apply --index <file>`",
  );
});

const sessionEndInput = (cwd: string) =>
  JSON.stringify({ session_id: "s-1", reason: "other", cwd, hook_event_name: "SessionEnd" });

test("session-end writes session.stopped with the session and the reason", async () => {
  await setup();
  const output = await runSessionEndHook(sessionEndInput(taskWorktree));
  const logged = await readEventLog(path.join(taskWorktree, ".tenbox"));
  expect(output).toEqual({});
  expect(logged.at(-1)).toMatchObject({
    type: "session.stopped",
    project: "k7f3qa",
    task: "T-1",
    session: "s-1",
    reason: "other",
  });
});

test("session-end outside a task worktree, or on a broken input, prints {} and writes nothing", async () => {
  await setup();
  const inMain = await runSessionEndHook(sessionEndInput(project.mainDir));
  const broken = await runSessionEndHook('{"reason":"other"}');
  expect([inMain, broken]).toEqual([{}, {}]);
  const logged = await readEventLog(path.join(taskWorktree, ".tenbox"));
  expect(logged.map((event) => event?.type)).toEqual(["task.started"]);
});
