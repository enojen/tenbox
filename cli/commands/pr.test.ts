import { afterEach, beforeEach, expect, test } from "bun:test";
import path from "node:path";
import { z } from "zod";
import { eventLogDir, eventLogFile } from "../../domain/events.ts";
import { files } from "../infra/files.ts";
import { git } from "../infra/git.ts";
import { tenbox } from "../test/cli.ts";
import { writeTaskEvent } from "../test/helpers.ts";
import { makeTempProject, type TempProject } from "../test/tempProject.ts";
import {
  type FakeTenport,
  PULL_REQUEST_NUMBER,
  PULL_REQUEST_URL,
  startFakeTenport,
  TENPORT_TOKEN,
} from "../test/tenport.ts";
import { runSubagentStopHook } from "./hook.ts";

const USAGE_EXIT = 2;
const FAILURE_EXIT = 1;
const HTTP_OK = 200;
const HTTP_CONFLICT = 409;
const GATE_ID = "019a0000-0000-7000-8000-00000000ga7e";

let project: TempProject;
let tenport: FakeTenport;
let env: Record<string, string>;
let taskWorktree: string;

beforeEach(async () => {
  project = await makeTempProject({ "tenbox.yaml": "project: demo\n" });
  tenport = startFakeTenport();
  env = { TENPORT_URL: tenport.url, TENPORT_TOKEN };
  await tenbox(["start", "T-1", "--no-claude", "--no-setup"], project.mainDir);
  taskWorktree = path.join(project.wtRoot, "demo", "T-1");
  await files.write(path.join(taskWorktree, "a.ts"), "export const a = 1;\n");
  await git.run(["add", "a.ts"], taskWorktree);
  await git.run(["commit", "-q", "-m", "a"], taskWorktree);
});

afterEach(async () => {
  tenport.stop();
  await project.remove();
});

const SentPullRequestSchema = z.object({ description: z.string() });

const pullRequests = () =>
  tenport.requests().filter((request) => request.path === "/pull-requests");

async function head(): Promise<string> {
  return await git.run(["rev-parse", "HEAD"], taskWorktree);
}

async function writeGate(sha: string): Promise<void> {
  const eventLog = eventLogDir(path.join(taskWorktree, ".tenbox"));
  const at = new Date().toISOString();
  const gate = { id: GATE_ID, at, type: "gate.passed", project: "k7f3qa", task: "T-1", sha };
  await files.writeJson(eventLogFile(eventLog, GATE_ID), gate);
}

async function writeGateAtHead(): Promise<void> {
  const sha = await head();
  await writeGate(sha);
}

async function writeRecords(): Promise<void> {
  const intent = ["--goal", "Cancel a booking", "--behaviour", "frees the slot"];
  await tenbox(["record", "intent", "T-1", ...intent, "--new-file", "a.ts"], taskWorktree);
  await tenbox(["record", "decision", "T-1", "--text", "keep the slot table"], taskWorktree);
  const proof = ["--behaviour", "frees the slot", "--file", "a.test.ts", "--test", "frees"];
  await tenbox(["proof", "T-1", ...proof, "--failure", "expected 1, got 0"], taskWorktree);
  await tenbox(["try", "write", "T-1", "--none", "--reason", "no HTTP change"], taskWorktree);
}

const DESCRIPTION = [
  "## Intent",
  "",
  "Cancel a booking",
  "",
  "Behaviours:",
  "- frees the slot",
  "",
  "New files:",
  "- `a.ts`",
  "",
  "## Decisions",
  "",
  "- keep the slot table",
  "",
  "## Proofs",
  "",
  "- frees the slot: `frees` in `a.test.ts`; before the change it failed: expected 1, got 0",
  "",
  "## New words",
  "",
  "No new words.",
  "",
  "## Try",
  "",
  "No Try: no HTTP change",
  "",
  "## Review",
  "",
  "No review was recorded.",
].join("\n");

test("after a gate.passed at HEAD it sends the description of the records and prints the new draft PR", async () => {
  await writeRecords();
  await writeGateAtHead();

  const run = await tenbox(["pr", "T-1"], taskWorktree, env);

  expect(run.exitCode).toBe(0);
  expect(run.json).toEqual({
    ok: true,
    task: "T-1",
    state: "created",
    pr: { number: PULL_REQUEST_NUMBER, url: PULL_REQUEST_URL, draft: true },
  });
  const [request] = pullRequests();
  expect(request?.method).toBe("POST");
  expect(request?.authorization).toBe(`Bearer ${TENPORT_TOKEN}`);
  expect(request?.body).toEqual({
    project: "k7f3qa",
    task: "T-1",
    description: DESCRIPTION,
    ready: false,
  });
});

test("a second run with --ready updates the open PR and makes it ready", async () => {
  await writeGateAtHead();
  await tenbox(["pr", "T-1"], taskWorktree, env);

  const run = await tenbox(["pr", "T-1", "--ready"], taskWorktree, env);

  expect(run.json).toMatchObject({ state: "updated", pr: { draft: false } });
  expect(pullRequests()[1]?.body).toMatchObject({ ready: true });
});

test("without records each section says that nothing was recorded", async () => {
  await writeGateAtHead();

  await tenbox(["pr", "T-1"], taskWorktree, env);

  const { description } = SentPullRequestSchema.parse(pullRequests()[0]?.body);
  expect(description).toContain("## Intent\n\nNo intent was recorded.");
  expect(description).toContain("## Decisions\n\nNo decision was recorded.");
  expect(description).toContain("## Proofs\n\nNo proof was recorded.");
  expect(description).toContain("## Try\n\nNo Try record was written.");
});

async function writeReview(review: object): Promise<void> {
  const message = `Review.\n\`\`\`json\n${JSON.stringify(review)}\n\`\`\``;
  await writeReviewMessage(message);
}

async function writeReviewMessage(message: string): Promise<void> {
  const input = {
    cwd: taskWorktree,
    agent_type: "tenbox:reviewer",
    last_assistant_message: message,
  };
  await runSubagentStopHook(JSON.stringify(input));
}

test("the new words of every review and the last review go into New words and Review", async () => {
  const slot = { word: "slot", meaning: "a free time of a room" };
  const item = { file: "a.ts", lines: "1", reason: "a stays 1 after the cancel" };
  const finding = { title: "Old slots stay", why: "w", what: "x", done: "d" };
  await writeReview({
    items: [{ file: "b.ts", reason: "fixed" }],
    new_words: [slot],
    findings: [],
  });
  await writeReview({ items: [item], new_words: [], findings: [finding] });
  await writeGateAtHead();

  await tenbox(["pr", "T-1"], taskWorktree, env);

  const { description } = SentPullRequestSchema.parse(pullRequests()[0]?.body);
  expect(description).toContain("## New words\n\n- `slot`: a free time of a room\n");
  expect(description).toEndWith(
    [
      "## Review",
      "",
      "Reviews: 2.",
      "",
      "Open items of the last review:",
      "- a.ts:1: a stays 1 after the cancel",
      "",
      "Findings outside the task:",
      "- Old slots stay. Why: w What: x Done when: d",
    ].join("\n"),
  );
});

test("a last review without a JSON block shows its text", async () => {
  await writeReviewMessage("No bugs.\nAll good.");
  await writeGateAtHead();

  await tenbox(["pr", "T-1"], taskWorktree, env);

  const { description } = SentPullRequestSchema.parse(pullRequests()[0]?.body);
  expect(description).toEndWith(
    [
      "Reviews: 1.",
      "",
      "The last review ended without a JSON block. Its text:",
      "> No bugs.",
      "> All good.",
    ].join("\n"),
  );
});

test("without a gate.passed it is no-gate and sends nothing", async () => {
  const run = await tenbox(["pr", "T-1"], taskWorktree, env);

  expect(run.exitCode).toBe(FAILURE_EXIT);
  expect(run.json).toMatchObject({ ok: false, code: "no-gate" });
  const sha = await head();
  expect(run.json.error).toContain(sha);
  expect(pullRequests()).toEqual([]);
});

test("a gate.passed at an older commit is no-gate", async () => {
  await writeGateAtHead();
  await git.run(["commit", "-q", "--allow-empty", "-m", "later"], taskWorktree);

  const run = await tenbox(["pr", "T-1"], taskWorktree, env);

  expect(run.json).toMatchObject({ ok: false, code: "no-gate" });
  expect(pullRequests()).toEqual([]);
});

test("a gate.passed that only Tenport has counts", async () => {
  const sha = await head();
  tenport.storedEvents.push({
    id: GATE_ID,
    at: "2026-12-05T10:00:00.000Z",
    type: "gate.passed",
    project: "k7f3qa",
    task: "T-1",
    sha,
  });

  const run = await tenbox(["pr", "T-1"], taskWorktree, env);

  expect(run.json).toMatchObject({ ok: true, state: "created" });
});

test("a dirty task worktree is dirty-worktree, before the gate and before any request", async () => {
  await files.write(path.join(taskWorktree, "b.ts"), "export const b = 2;\n");

  const run = await tenbox(["pr", "T-1"], taskWorktree, env);

  expect(run.exitCode).toBe(FAILURE_EXIT);
  expect(run.json).toMatchObject({ ok: false, code: "dirty-worktree" });
  expect(tenport.requests()).toEqual([]);
});

test("without Tenport it is no-tenport", async () => {
  await writeGateAtHead();

  const run = await tenbox(["pr", "T-1"], taskWorktree);

  expect(run.json).toMatchObject({ ok: false, code: "no-tenport" });
});

test("a refusal of Tenport, such as stale checks, is an http error", async () => {
  await writeGateAtHead();
  tenport.answerNext(HTTP_OK);
  tenport.answerNext(HTTP_CONFLICT);

  const run = await tenbox(["pr", "T-1"], taskWorktree, env);

  expect(run.exitCode).toBe(FAILURE_EXIT);
  expect(run.json).toMatchObject({ ok: false, code: "http" });
  expect(String(run.json.error)).toContain("HTTP 409");
});

test("without an id it is a usage error", async () => {
  const run = await tenbox(["pr"], taskWorktree, env);

  expect(run.exitCode).toBe(USAGE_EXIT);
  expect(run.json).toMatchObject({ code: "usage" });
});

async function tryDescription(): Promise<string> {
  await tenbox(["pr", "T-1"], taskWorktree, env);
  return SentPullRequestSchema.parse(pullRequests()[0]?.body).description;
}

async function writeScenarios(): Promise<void> {
  const scenarios = ["--scenario", "list the items", "--scenario", "add an item"];
  await tenbox(["try", "write", "T-1", ...scenarios], taskWorktree);
}

test("the Try section lists the scenarios and says that no Try run happened", async () => {
  await writeScenarios();
  await writeGateAtHead();

  const description = await tryDescription();

  expect(description).toContain(
    "## Try\n\nScenarios:\n- list the items\n- add an item\n\nNo Try run was recorded.\n\n## Review",
  );
});

async function writeTryRun(run: {
  ok: boolean;
  errors: string[];
  warnings?: string[];
}): Promise<void> {
  await writeScenarios();
  await writeGateAtHead();
  const sha = await head();
  await writeTaskEvent(taskWorktree, { id: "019a-try-1", type: "try.finished", ...run, sha });
}

test("the Try section shows the errors of a red Try run", async () => {
  await writeTryRun({ ok: false, errors: ["POST /items gives 500", "e2"] });

  const description = await tryDescription();

  expect(description).toContain(
    "Scenarios:\n- list the items\n- add an item\n\nTry run: failed with 2 errors:\n- POST /items gives 500\n- e2\n\n## Review",
  );
});

test("the Try section shows a green Try run", async () => {
  await writeTryRun({ ok: true, errors: [] });

  const description = await tryDescription();

  expect(description).toContain("Try run: green.\n\n## Review");
});

test("the Try section lists the warnings of a green Try run", async () => {
  await writeTryRun({
    ok: true,
    errors: [],
    warnings: ["N+1 in GET /items: select x ran 3 times"],
  });

  const description = await tryDescription();

  expect(description).toContain(
    "Try run: green, with 1 warning:\n- N+1 in GET /items: select x ran 3 times\n\n## Review",
  );
});

test("the Try section lists the warnings of a red Try run after its errors", async () => {
  await writeTryRun({ ok: false, errors: ["e1"], warnings: ["w1", "w2"] });

  const description = await tryDescription();

  expect(description).toContain(
    "Try run: failed with 1 errors:\n- e1\n\nWarnings:\n- w1\n- w2\n\n## Review",
  );
});
