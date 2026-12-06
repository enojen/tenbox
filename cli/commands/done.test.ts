import { afterEach, beforeEach, expect, test } from "bun:test";
import path from "node:path";
import { eventLogDir, eventLogFile } from "../../domain/events.ts";
import { files } from "../infra/files.ts";
import { git } from "../infra/git.ts";
import { type FakeClaude, makeFakeClaude, tenbox } from "../test/cli.ts";
import { readEventLog, waitFor } from "../test/helpers.ts";
import { makeTempProject, type TempProject } from "../test/tempProject.ts";

const USAGE_EXIT = 2;
const FAILURE_EXIT = 1;
const REVIEW_ID = "019a0000-0000-7000-8000-0000000review";
const BEHAVIOUR = "frees the slot";

let project: TempProject;
let origin: string;
let taskWorktree: string;
let claude: FakeClaude;

beforeEach(async () => {
  project = await makeTempProject({ "tenbox.yaml": 'project: demo\nchecks:\n  unit: "true"\n' });
  origin = await project.addOrigin();
  await tenbox(["start", "T-1", "--no-claude", "--no-setup"], project.mainDir);
  taskWorktree = path.join(project.wtRoot, "demo", "T-1");
  claude = await makeFakeClaude(project.root);
  await files.write(path.join(taskWorktree, "a.ts"), "export const a = 1;\n");
  await git.run(["add", "a.ts"], taskWorktree);
  await git.run(["commit", "-q", "-m", "a"], taskWorktree);
});

afterEach(async () => {
  await project.remove();
});

const run = (args: string[]) => tenbox(args, taskWorktree, claude.env);

async function head(): Promise<string> {
  return await git.run(["rev-parse", "HEAD"], taskWorktree);
}

async function pushedHead(): Promise<string | null> {
  return await git.findCommit(origin, "refs/heads/feat/T-1");
}

async function writeReview(): Promise<void> {
  const eventLog = eventLogDir(path.join(taskWorktree, ".tenbox"));
  const review = {
    id: REVIEW_ID,
    at: new Date().toISOString(),
    type: "review.finished",
    project: "k7f3qa",
    task: "T-1",
    items: [],
    new_words: [],
    findings: [],
  };
  await files.writeJson(eventLogFile(eventLog, REVIEW_ID), review);
}

async function writeProof(): Promise<void> {
  const proof = ["--behaviour", BEHAVIOUR, "--file", "a.test.ts", "--test", "frees"];
  await run(["proof", "T-1", ...proof, "--failure", "expected 1, got 0"]);
}

async function writeEveryRecord(): Promise<void> {
  await run(["record", "intent", "T-1", "--goal", "Cancel a booking", "--behaviour", BEHAVIOUR]);
  await writeProof();
  await run(["check", "T-1"]);
  await writeReview();
  await run(["try", "write", "T-1", "--none", "--reason", "no HTTP change"]);
  await run(["record", "note", "T-1", "--text", "ready"]);
}

async function addFullCheck(): Promise<void> {
  await files.write(
    path.join(taskWorktree, ".tenbox", "override.yaml"),
    'checks:\n  fast:\n    unit: "true"\n  full:\n    e2e: "true"\n',
  );
}

const fullChecks = async () => {
  const logged = await readEventLog(path.join(taskWorktree, ".tenbox"));
  return logged.filter((event) => event?.type === "check.finished" && event.tier === "full");
};

const settledFullCheck = () =>
  waitFor(async () => {
    const [finished] = await fullChecks();
    return finished;
  });

const gateEvents = async () => {
  const logged = await readEventLog(path.join(taskWorktree, ".tenbox"));
  return logged.filter((event) => event?.type === "gate.passed");
};

test("with every record it pushes the branch, writes gate.passed at HEAD and starts the check run in the background", async () => {
  await addFullCheck();
  await writeEveryRecord();
  const sha = await head();

  const done = await run(["done", "T-1"]);

  const pushed = await pushedHead();
  const gates = await gateEvents();
  expect(done.exitCode).toBe(0);
  expect(done.json).toEqual({
    ok: true,
    task: "T-1",
    step: "check",
    claude: { session: "tenbox-T-1", state: "skipped" },
  });
  expect(pushed).toBe(sha);
  expect(gates).toEqual([expect.objectContaining({ sha, task: "T-1" })]);
  expect(done.err).not.toContain("warning");
  const settled = await settledFullCheck();
  expect(settled).toMatchObject({ tier: "full", sha, ok: true });
  const log = path.join(taskWorktree, ".tenbox", `check-run-${sha}.log`);
  const logged = await waitFor(async () => {
    const text = await files.read(log);
    return text?.includes("pr-worker") ? text : undefined;
  });
  expect(logged).toContain('"step": "pr-worker"');
  const calls = await waitFor(async () => {
    const found = await claude.calls();
    return found.some((call) => call.args[0] === "--bg") ? found : undefined;
  });
  expect(calls.at(-1)?.args).toEqual(expect.arrayContaining(["--bg", "--", "/tenbox:tenbox T-1"]));
});

test("on a project without a full check it starts the pr-worker and no check run", async () => {
  await writeEveryRecord();

  const done = await run(["done", "T-1"]);

  const calls = await claude.calls();
  expect(done.json).toEqual({
    ok: true,
    task: "T-1",
    step: "pr-worker",
    claude: { session: "tenbox-T-1", state: "started" },
  });
  expect(calls.at(-1)?.args).toEqual(expect.arrayContaining(["--bg", "--", "/tenbox:tenbox T-1"]));
  const finished = await fullChecks();
  expect(finished).toEqual([]);
});

test("without records and with a dirty worktree it is gate-refused with the missing list", async () => {
  await files.write(path.join(taskWorktree, "b.ts"), "export const b = 2;\n");

  const done = await run(["done", "T-1"]);

  const pushed = await pushedHead();
  const gates = await gateEvents();
  const calls = await claude.calls();
  expect(done.exitCode).toBe(FAILURE_EXIT);
  expect(done.json).toMatchObject({
    ok: false,
    code: "gate-refused",
    details: { missing: ["clean-worktree", "fast-check", "review", "try"] },
  });
  expect(pushed).toBeNull();
  expect(gates).toEqual([]);
  expect(calls).toEqual([]);
});

test("a behaviour of the intent without a proof is the missing proof", async () => {
  await writeEveryRecord();
  await run([
    "record",
    "intent",
    "T-1",
    "--goal",
    "g",
    "--behaviour",
    "b2",
    "--behaviour",
    BEHAVIOUR,
  ]);

  const done = await run(["done", "T-1"]);

  expect(done.json).toMatchObject({ code: "gate-refused", details: { missing: ["proof"] } });
});

test("the gate-refused text names the unproved behaviour and not the proved one", async () => {
  await writeEveryRecord();
  await run([
    "record",
    "intent",
    "T-1",
    "--goal",
    "g",
    "--behaviour",
    "b2",
    "--behaviour",
    BEHAVIOUR,
  ]);

  const done = await run(["done", "T-1"]);

  expect(done.json).toMatchObject({
    code: "gate-refused",
    error: expect.stringContaining('missing proof ("b2")'),
    details: { missing: ["proof"] },
  });
  expect(JSON.stringify(done.json)).not.toContain(`("${BEHAVIOUR}"`);
});

test("a commit after the fast check is the missing fast check", async () => {
  await writeEveryRecord();
  await git.run(["commit", "-q", "--allow-empty", "-m", "later"], taskWorktree);

  const done = await run(["done", "T-1"]);

  expect(done.json).toMatchObject({ code: "gate-refused", details: { missing: ["fast-check"] } });
});

test("a full check after the green fast check at HEAD does not hide it from the gate", async () => {
  await writeEveryRecord();
  await files.write(
    path.join(taskWorktree, ".tenbox", "override.yaml"),
    'checks:\n  fast:\n    unit: "true"\n  full:\n    e2e: "false"\n',
  );
  const full = await run(["check", "T-1", "--tier", "full"]);

  const done = await run(["done", "T-1"]);

  expect(full.json).toMatchObject({ ok: false, tier: "full" });
  expect(done.json).toMatchObject({ ok: true, step: "worker" });
});

test("a review before the last gate.passed does not count for the next gate", async () => {
  await writeEveryRecord();
  await run(["done", "T-1"]);
  await git.run(["commit", "-q", "--allow-empty", "-m", "fix"], taskWorktree);
  await run(["check", "T-1"]);

  const done = await run(["done", "T-1"]);

  expect(done.json).toMatchObject({ code: "gate-refused", details: { missing: ["review"] } });
});

test("without an intent and a note it passes with a warning on stderr", async () => {
  await addFullCheck();
  await run(["check", "T-1"]);
  await writeReview();
  await run(["try", "write", "T-1", "--none", "--reason", "no HTTP change"]);

  const done = await run(["done", "T-1"]);

  expect(done.json).toMatchObject({ ok: true, step: "check" });
  expect(done.err).toContain("tenbox done: warning: missing intent, note");
  await settledFullCheck();
});

test("a failed push stops the gate before gate.passed", async () => {
  await writeEveryRecord();
  await git.run(["remote", "set-url", "origin", path.join(project.root, "gone.git")], taskWorktree);

  const done = await run(["done", "T-1"]);

  expect(done.exitCode).toBe(FAILURE_EXIT);
  const gates = await gateEvents();
  expect(done.json).toMatchObject({ ok: false, code: "git" });
  expect(gates).toEqual([]);
});

test("without an id it is a usage error", async () => {
  const done = await run(["done"]);

  expect(done.exitCode).toBe(USAGE_EXIT);
  expect(done.json).toMatchObject({ code: "usage" });
});
