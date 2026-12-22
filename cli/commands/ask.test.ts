import { afterEach, beforeEach, expect, test } from "bun:test";
import path from "node:path";
import { processes } from "../infra/processes.ts";
import { tenbox } from "../test/cli.ts";
import { writeTaskEvent } from "../test/helpers.ts";
import { makeTempProject, type TempProject } from "../test/tempProject.ts";
import { foldedCardsOf } from "../test/tenport.ts";

const USAGE_EXIT = 2;
const FAILURE_EXIT = 1;
const CARD_WAIT_MS = 10;
const MIN_PAUSED_MS = 900;
const MAX_EXIT_MS = 2000;
const PROCESS_TIMEOUT_MS = 8000;
const CLI_MAIN = path.join(import.meta.dir, "..", "main.ts");

let project: TempProject;
let taskWorktree: string;

beforeEach(async () => {
  project = await makeTempProject({ "tenbox.yaml": "project: demo\n" });
  await tenbox(["start", "T-1", "--no-claude", "--no-setup"], project.mainDir);
  taskWorktree = path.join(project.wtRoot, "demo", "T-1");
  project.tenport.setFoldedTask(foldedCardsOf);
});

afterEach(async () => {
  await project.remove();
});

async function waitForOpenedCard(): Promise<string> {
  const opened = project.tenport.storedEvents.find((event) => event.type === "card.opened");
  if (typeof opened?.id === "string") return opened.id;
  await Bun.sleep(CARD_WAIT_MS);
  return await waitForOpenedCard();
}

test("ask opens a card and prints the answer once a card.answered for its card appears", async () => {
  const asking = tenbox(
    ["ask", "T-1", "--question", "Which one?", "--option", "a", "--option", "b"],
    taskWorktree,
  );
  const card = await waitForOpenedCard();
  writeTaskEvent(project.tenport, {
    id: "019a0000-0000-7000-8000-00000000aaaa",
    type: "card.answered",
    card: "another-card",
    answer: "not mine",
  });
  writeTaskEvent(project.tenport, {
    id: "019a0000-0000-7000-8000-00000000bbbb",
    type: "card.answered",
    card,
    answer: "b",
  });

  const ask = await asking;

  expect(ask.exitCode).toBe(0);
  expect(ask.json).toEqual({ ok: true, task: "T-1", card, answer: "b" });
  const events = project.tenport.storedEvents;
  const opened = events.find((event) => event.type === "card.opened");
  expect(opened).toMatchObject({ question: "Which one?", options: ["a", "b"] });
});

test("the ask process exits after the answer while Tenport keeps the stream open", async () => {
  const asking = processes.run(
    [process.execPath, CLI_MAIN, "ask", "T-1", "--question", "Which one?"],
    { cwd: taskWorktree, timeoutMs: PROCESS_TIMEOUT_MS },
  );
  const card = await waitForOpenedCard();
  writeTaskEvent(project.tenport, {
    id: "019a0000-0000-7000-8000-00000000eeee",
    type: "card.answered",
    card,
    answer: "a",
  });
  const answered = Date.now();

  const ask = await asking;

  expect(Date.now() - answered).toBeLessThan(MAX_EXIT_MS);
  expect(ask.exitCode).toBe(0);
  expect(JSON.parse(ask.stdout)).toEqual({ ok: true, task: "T-1", card, answer: "a" });
});

test("ask with a short timeout writes card.expired, no note, and fails with card-unanswered", async () => {
  const ask = await tenbox(
    ["ask", "T-1", "--question", "Which one?", "--timeout", "1"],
    taskWorktree,
  );

  expect(ask.exitCode).toBe(FAILURE_EXIT);
  expect(ask.json).toMatchObject({ ok: false, code: "card-unanswered" });
  const events = project.tenport.storedEvents;
  const card = events.find((event) => event.type === "card.opened")?.id;
  const expired = events.find((event) => event.type === "card.expired");
  expect(expired).toMatchObject({ card, seconds: 1 });
  expect(events.some((event) => event.type === "note.added")).toBe(false);
});

test("an expired card stays the open card: answer answers it", async () => {
  await tenbox(["ask", "T-1", "--question", "Which one?", "--timeout", "1"], taskWorktree);
  const afterAsk = project.tenport.storedEvents;
  const card = afterAsk.find((event) => event.type === "card.opened")?.id;

  const answer = await tenbox(["answer", "T-1", "--text", "a"], taskWorktree);
  expect(answer.json).toMatchObject({ ok: true, card });
  const afterAnswer = project.tenport.storedEvents;
  const answered = afterAnswer.find((event) => event.type === "card.answered");
  expect(answered).toMatchObject({ card, answer: "a" });
});

test("ask waits for the answer on the event stream of the task, not in its task state", async () => {
  project.tenport.requests().length = 0;

  await tenbox(["ask", "T-1", "--question", "Which one?", "--timeout", "1"], taskWorktree);

  const requests = project.tenport.requests();
  const follows = requests.filter((request) => request.path === "/tasks/T-1/events");
  expect(follows.map((request) => new URLSearchParams(request.query).get("follow"))).toEqual([
    "true",
  ]);
  expect(requests.map((request) => request.path)).not.toContain("/tasks/T-1/state");
});

test("ask follows the stream again after the last event it read when the stream ends", async () => {
  project.tenport.endStreams();
  const asking = tenbox(["ask", "T-1", "--question", "Which one?"], taskWorktree);
  const card = await waitForOpenedCard();
  const position = project.tenport.storedEvents.length;
  await Bun.sleep(CARD_WAIT_MS * 5);
  writeTaskEvent(project.tenport, {
    id: "019a0000-0000-7000-8000-00000000cccc",
    type: "card.answered",
    card,
    answer: "a",
  });

  const ask = await asking;

  expect(ask.json).toEqual({ ok: true, task: "T-1", card, answer: "a" });
  const afters = project.tenport
    .requests()
    .filter((request) => request.path === "/tasks/T-1/events")
    .map((request) => new URLSearchParams(request.query).get("after"));
  expect(afters[0]).toBeNull();
  expect(afters).toContain(String(position));
});

test("ask follows the stream again after Tenport answered 502 while it starts, with a pause between tries", async () => {
  project.tenport.refuseNextFollow(502);
  project.tenport.refuseNextFollow(502);
  const started = Date.now();
  const asking = tenbox(["ask", "T-1", "--question", "Which one?"], taskWorktree);
  const card = await waitForOpenedCard();
  writeTaskEvent(project.tenport, {
    id: "019a0000-0000-7000-8000-00000000dddd",
    type: "card.answered",
    card,
    answer: "a",
  });

  const ask = await asking;

  expect(ask.json).toEqual({ ok: true, task: "T-1", card, answer: "a" });
  expect(Date.now() - started).toBeGreaterThanOrEqual(MIN_PAUSED_MS);
});

test("ask without a question is a usage error", async () => {
  const ask = await tenbox(["ask", "T-1"], taskWorktree);

  expect(ask.exitCode).toBe(USAGE_EXIT);
  expect(ask.json).toMatchObject({ code: "usage" });
});
