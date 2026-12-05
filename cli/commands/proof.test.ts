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

const proofFlags = [
  "--behaviour",
  "frees the slot",
  "--file",
  "src/cancel.test.ts",
  "--test",
  "cancel frees the slot",
  "--failure",
  "expected 1, got 0",
];

afterEach(async () => {
  await project.remove();
});

test("proof writes proof.recorded with the behaviour, the file, the test and the failure", async () => {
  await setup();
  const run = await tenbox(["proof", "T-1", ...proofFlags], taskWorktree);
  const proof = {
    type: "proof.recorded",
    project: "k7f3qa",
    task: "T-1",
    behaviour: "frees the slot",
    file: "src/cancel.test.ts",
    test: "cancel frees the slot",
    failure: "expected 1, got 0",
  };
  expect(run.exitCode).toBe(0);
  expect(run.json).toMatchObject({ ok: true, task: "T-1", event: proof });
  const logged = await readEventLog(path.join(taskWorktree, ".tenbox"));
  expect(run.json.event).toEqual(logged.at(-1));
});

test("proof without one of its four flags is a usage error", async () => {
  await setup();
  const argsList = [
    ["proof", "T-1", ...proofFlags.slice(2)],
    ["proof", "T-1", ...proofFlags.slice(0, -1), ""],
    ["proof", ...proofFlags],
  ];
  const codes = await failureCodes(argsList, taskWorktree);
  expect(codes).toEqual(argsList.map(() => [2, "usage"]));
});
