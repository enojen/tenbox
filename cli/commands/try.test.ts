import { afterEach, expect, test } from "bun:test";
import path from "node:path";
import { failureCodes, tenbox } from "../test/cli.ts";
import { readEventLog } from "../test/helpers.ts";
import { makeTempProject, type TempProject } from "../test/tempProject.ts";

let project: TempProject;
let taskWorktree: string;

async function setup(): Promise<void> {
  project = await makeTempProject({ "tenbox.yaml": "project: demo\n" });
  await tenbox(["start", "T-1", "--no-claude", "--no-setup"], project.mainDir);
  taskWorktree = path.join(project.wtRoot, "demo", "T-1");
}

afterEach(async () => {
  await project.remove();
});

test("try write --none writes try.written with the reason", async () => {
  await setup();
  const run = await tenbox(["try", "write", "T-1", "--none", "--reason", "a CLI"], taskWorktree);
  const written = { type: "try.written", project: "k7f3qa", task: "T-1", none: true };
  expect(run.exitCode).toBe(0);
  expect(run.json).toMatchObject({ ok: true, task: "T-1", event: { ...written, reason: "a CLI" } });
  const logged = await readEventLog(path.join(taskWorktree, ".tenbox"));
  expect(run.json.event).toEqual(logged.at(-1));
});

test("try write without --none or a reason, or another action, is a usage error", async () => {
  await setup();
  const argsList = [
    ["try", "write", "T-1", "--reason", "r"],
    ["try", "write", "T-1", "--none"],
    ["try", "show", "T-1", "--none", "--reason", "r"],
    ["try", "write", "--none", "--reason", "r"],
  ];
  const codes = await failureCodes(argsList, taskWorktree);
  expect(codes).toEqual(argsList.map(() => [2, "usage"]));
  const logged = await readEventLog(path.join(taskWorktree, ".tenbox"));
  expect(logged.map((event) => event?.type)).toEqual(["task.started"]);
});
