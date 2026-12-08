import { afterEach, beforeEach, expect, test } from "bun:test";
import path from "node:path";
import type { LoggedEvent } from "../../domain/events.ts";
import { files } from "../infra/files.ts";
import { git } from "../infra/git.ts";
import { type FakeClaude, makeFakeClaude, tenbox } from "../test/cli.ts";
import { readEventLog, waitFor, writeTaskEvent } from "../test/helpers.ts";
import { makeTempProject, type TempProject } from "../test/tempProject.ts";

const USAGE_EXIT = 2;
const FAILURE_EXIT = 1;
const CARD = "019a0000-0000-7000-8000-00000000ca7d";

let project: TempProject;
let taskWorktree: string;
let claude: FakeClaude;

beforeEach(async () => {
  project = await makeTempProject({ "tenbox.yaml": "project: demo\n" });
  await tenbox(["start", "T-1", "--no-claude", "--no-setup"], project.mainDir);
  taskWorktree = path.join(project.wtRoot, "demo", "T-1");
  claude = await makeFakeClaude(project.root);
});

afterEach(async () => {
  await project.remove();
});

const run = (args: string[]) => tenbox(args, taskWorktree, claude.env);

const openCard = () =>
  writeTaskEvent(taskWorktree, {
    id: CARD,
    type: "card.opened",
    question: "Which one?",
    options: ["a", "b"],
  });

const backgroundStarts = async () => {
  const calls = await claude.calls();
  return calls.filter((call) => call.args[0] === "--bg");
};

const loggedTypes = async (): Promise<string[]> => {
  const all = await readEventLog(path.join(taskWorktree, ".tenbox"));
  return all.filter((event): event is LoggedEvent => event !== undefined).map((e) => e.type);
};

test("answer without an open card fails with no-card and writes nothing", async () => {
  const answer = await run(["answer", "T-1", "--text", "a"]);

  expect(answer.exitCode).toBe(FAILURE_EXIT);
  expect(answer.json).toMatchObject({ ok: false, code: "no-card" });
  const types = await loggedTypes();
  expect(types).toEqual(["task.started"]);
});

test("answer after an answered card fails with no-card", async () => {
  await openCard();
  await run(["answer", "T-1", "--text", "a"]);

  const again = await run(["answer", "T-1", "--text", "b"]);

  expect(again.json).toMatchObject({ ok: false, code: "no-card" });
});

test("answer writes card.answered for the open card and starts a worker when none runs", async () => {
  await openCard();

  const answer = await run(["answer", "T-1", "--text", "b"]);

  expect(answer.exitCode).toBe(0);
  expect(answer.json).toEqual({
    ok: true,
    task: "T-1",
    card: CARD,
    agent: { session: "tenbox-T-1", state: "started" },
  });
  const events = await readEventLog(path.join(taskWorktree, ".tenbox"));
  expect(events.find((event) => event?.type === "card.answered")).toMatchObject({
    card: CARD,
    answer: "b",
  });
  const starts = await backgroundStarts();
  expect(starts).toHaveLength(1);
});

test("answer starts no worker when one runs", async () => {
  await openCard();
  const real = await files.realPath(taskWorktree);
  await claude.setSessions([
    { id: "bg1", cwd: real, kind: "background", startedAt: 1, pid: 11, status: "busy" },
  ]);

  const answer = await run(["answer", "T-1", "--text", "b"]);

  expect(answer.json).toMatchObject({ ok: true, agent: { state: "exists" } });
  const starts = await backgroundStarts();
  expect(starts).toEqual([]);
});

test("answer starts a worker when the session that asked is idle", async () => {
  await openCard();
  const real = await files.realPath(taskWorktree);
  await claude.setSessions([
    { id: "bg1", cwd: real, kind: "background", startedAt: 1, pid: 11, status: "idle" },
  ]);

  const answer = await run(["answer", "T-1", "--text", "b"]);

  expect(answer.json).toMatchObject({ ok: true, agent: { state: "started" } });
  const starts = await backgroundStarts();
  expect(starts).toHaveLength(1);
});

test("answer starts the next step of the task: after a gate with no full check, the check run", async () => {
  await files.write(
    path.join(taskWorktree, ".tenbox", "override.yaml"),
    'checks:\n  fast:\n    unit: "true"\n  full:\n    e2e: "true"\n',
  );
  const sha = await git.run(["rev-parse", "HEAD"], taskWorktree);
  await writeTaskEvent(taskWorktree, {
    id: "019a0000-0000-7000-8000-00000000ga7e",
    type: "gate.passed",
    sha,
  });
  await openCard();

  const answer = await run(["answer", "T-1", "--text", "b"]);

  expect(answer.json).toMatchObject({ ok: true, agent: { state: "skipped" } });
  const finished = await waitFor(async () => {
    const logged = await readEventLog(path.join(taskWorktree, ".tenbox"));
    return logged.find((event) => event?.type === "check.finished");
  });
  expect(finished).toMatchObject({ tier: "full", sha });
});

test("answer without a text is a usage error", async () => {
  const answer = await run(["answer", "T-1"]);

  expect(answer.exitCode).toBe(USAGE_EXIT);
});
