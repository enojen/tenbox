import { afterEach, expect, test } from "bun:test";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { git } from "../infra/git.ts";
import { failureCodes, tenbox } from "../test/cli.ts";
import { makeTempProject, type TempProject } from "../test/tempProject.ts";
import { startFakeTenport } from "../test/tenport.ts";

let project: TempProject;
let taskWorktree: string;

async function setup(): Promise<void> {
  project = await makeTempProject({ "tenbox.yaml": "project: demo\n" });
  await tenbox(["start", "T-1", "--no-claude", "--no-setup"], project.mainDir);
  taskWorktree = path.join(project.wtRoot, "demo", "T-1");
}

const loggedRecords = async () => {
  const logged = project.tenport.storedEvents;
  return logged.filter((event) => event.type !== "task.started");
};

afterEach(async () => {
  await project.remove();
});

test("record intent writes intent.written with the goal, the behaviours and the new files", async () => {
  await setup();
  const run = await tenbox(
    [
      "record",
      "intent",
      "T-1",
      "--goal",
      "Cancel a booking",
      "--behaviour",
      "frees the slot",
      "--behaviour",
      "sends no mail",
      "--new-file",
      "src/cancel.ts",
    ],
    taskWorktree,
  );
  const intent = {
    type: "intent.written",
    project: "k7f3qa",
    task: "T-1",
    goal: "Cancel a booking",
    behaviours: ["frees the slot", "sends no mail"],
    new_files: ["src/cancel.ts"],
  };
  expect(run.exitCode).toBe(0);
  expect(run.json).toMatchObject({ ok: true, task: "T-1", event: intent });
  const logged = await loggedRecords();
  expect([run.json.event]).toEqual(logged);
});

test("record intent without a behaviour or a new file writes empty lists", async () => {
  await setup();
  const run = await tenbox(["record", "intent", "T-1", "--goal", "g"], taskWorktree);
  expect(run.json).toMatchObject({ event: { goal: "g", behaviours: [], new_files: [] } });
});

test("record decision and record note write decision.made and note.added", async () => {
  await setup();
  await tenbox(["record", "decision", "T-1", "--text", "keep the old table"], taskWorktree);
  await tenbox(["record", "note", "T-1", "--text", "the tests pass"], taskWorktree);
  const logged = await loggedRecords();
  expect(logged).toMatchObject([
    { type: "decision.made", text: "keep the old table" },
    { type: "note.added", text: "the tests pass" },
  ]);
});

test("an event from the task worktree carries its head and whether it is clean", async () => {
  await setup();
  const head = await git.run(["rev-parse", "HEAD"], taskWorktree);
  await tenbox(["record", "note", "T-1", "--text", "clean"], taskWorktree);
  await writeFile(path.join(taskWorktree, "new.ts"), "");
  await tenbox(["record", "note", "T-1", "--text", "dirty"], taskWorktree);
  const logged = await loggedRecords();
  expect(logged).toMatchObject([
    { text: "clean", head: head.trim(), clean: true },
    { text: "dirty", head: head.trim(), clean: false },
  ]);
});

test("a record goes to Tenport too when it is set", async () => {
  await setup();
  const tenport = startFakeTenport();
  tenport.use();
  await tenbox(["record", "note", "T-1", "--text", "n"], taskWorktree);
  tenport.stop();
  expect(tenport.events()).toMatchObject([{ type: "note.added", text: "n" }]);
});

test("a missing or empty flag, or an unknown kind, is a usage error and writes nothing", async () => {
  await setup();
  const argsList = [
    ["record", "intent", "T-1"],
    ["record", "intent", "T-1", "--goal", " "],
    ["record", "intent", "T-1", "--goal", "g", "--behaviour", ""],
    ["record", "note", "T-1"],
    ["record", "wish", "T-1", "--text", "t"],
    ["record", "note"],
  ];
  const codes = await failureCodes(argsList, taskWorktree);
  expect(codes).toEqual(argsList.map(() => [2, "usage"]));
  const logged = await loggedRecords();
  expect(logged).toEqual([]);
});

test("a task with no worktree is no-worktree", async () => {
  await setup();
  const run = await tenbox(["record", "note", "T-9", "--text", "t"], project.mainDir);
  expect([run.exitCode, run.json.code]).toEqual([1, "no-worktree"]);
});
