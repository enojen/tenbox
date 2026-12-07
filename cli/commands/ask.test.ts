import { afterEach, beforeEach, expect, test } from "bun:test";
import path from "node:path";
import type { LoggedEvent } from "../../domain/events.ts";
import { tenbox } from "../test/cli.ts";
import { readEventLog, writeTaskEvent } from "../test/helpers.ts";
import { makeTempProject, type TempProject } from "../test/tempProject.ts";

const USAGE_EXIT = 2;
const FAILURE_EXIT = 1;
const FAST_POLL = { TENBOX_CARD_POLL_MS: "20" };
const CARD_WAIT_MS = 10;

let project: TempProject;
let taskWorktree: string;

beforeEach(async () => {
  project = await makeTempProject({ "tenbox.yaml": "project: demo\n" });
  await tenbox(["start", "T-1", "--no-claude", "--no-setup"], project.mainDir);
  taskWorktree = path.join(project.wtRoot, "demo", "T-1");
});

afterEach(async () => {
  await project.remove();
});

const loggedEvents = async (): Promise<LoggedEvent[]> => {
  const all = await readEventLog(path.join(taskWorktree, ".tenbox"));
  return all.filter((event) => event !== undefined);
};

async function waitForOpenedCard(): Promise<string> {
  const events = await loggedEvents();
  const opened = events.find((event) => event.type === "card.opened");
  if (opened !== undefined) return opened.id;
  await Bun.sleep(CARD_WAIT_MS);
  return await waitForOpenedCard();
}

test("ask opens a card and prints the answer once a card.answered for its card appears", async () => {
  const asking = tenbox(
    ["ask", "T-1", "--question", "Which one?", "--option", "a", "--option", "b"],
    taskWorktree,
    FAST_POLL,
  );
  const card = await waitForOpenedCard();
  await writeTaskEvent(taskWorktree, {
    id: "019a0000-0000-7000-8000-00000000aaaa",
    type: "card.answered",
    card: "another-card",
    answer: "not mine",
  });
  await writeTaskEvent(taskWorktree, {
    id: "019a0000-0000-7000-8000-00000000bbbb",
    type: "card.answered",
    card,
    answer: "b",
  });

  const ask = await asking;

  expect(ask.exitCode).toBe(0);
  expect(ask.json).toEqual({ ok: true, task: "T-1", card, answer: "b" });
  const events = await loggedEvents();
  const opened = events.find((event) => event.type === "card.opened");
  expect(opened).toMatchObject({ question: "Which one?", options: ["a", "b"] });
});

test("ask with a short timeout writes card.expired, no note, and fails with card-unanswered", async () => {
  const ask = await tenbox(
    ["ask", "T-1", "--question", "Which one?", "--timeout", "1"],
    taskWorktree,
    FAST_POLL,
  );

  expect(ask.exitCode).toBe(FAILURE_EXIT);
  expect(ask.json).toMatchObject({ ok: false, code: "card-unanswered" });
  const events = await loggedEvents();
  const card = events.find((event) => event.type === "card.opened")?.id;
  const expired = events.find((event) => event.type === "card.expired");
  expect(expired).toMatchObject({ card, seconds: 1 });
  expect(events.some((event) => event.type === "note.added")).toBe(false);
});

test("an expired card stays the open card: status shows it and answer answers it", async () => {
  await tenbox(
    ["ask", "T-1", "--question", "Which one?", "--timeout", "1"],
    taskWorktree,
    FAST_POLL,
  );
  const afterAsk = await loggedEvents();
  const card = afterAsk.find((event) => event.type === "card.opened")?.id;

  const status = await tenbox(["status", "T-1"], taskWorktree);
  expect(status.json).toMatchObject({ card: { card, question: "Which one?" } });

  const answer = await tenbox(["answer", "T-1", "--text", "a"], taskWorktree);
  expect(answer.json).toMatchObject({ ok: true, card });
  const afterAnswer = await loggedEvents();
  const answered = afterAnswer.find((event) => event.type === "card.answered");
  expect(answered).toMatchObject({ card, answer: "a" });
});

test("ask without a question is a usage error", async () => {
  const ask = await tenbox(["ask", "T-1"], taskWorktree);

  expect(ask.exitCode).toBe(USAGE_EXIT);
  expect(ask.json).toMatchObject({ code: "usage" });
});
