import { afterEach, expect, test } from "bun:test";
import { makeTempProject, type TempProject } from "../test/tempProject.ts";
import { RUNTIME_NAME } from "../test/tenport.ts";
import { runs } from "./runs.ts";

let project: TempProject;

afterEach(async () => {
  await project.remove();
});

test("waitUntilReady fails with runtime-not-ready when the runtime has no address in the time limit", async () => {
  project = await makeTempProject({ "tenbox.yaml": "project: demo\n" });
  project.tenport.runtime.address = null;
  project.tenport.runtime.sidecar = null;

  await expect(runs.waitUntilReady({ name: RUNTIME_NAME, timeoutMs: 0 })).rejects.toMatchObject({
    code: "runtime-not-ready",
  });
});

test("waitUntilReady returns when the runtime has its addresses", async () => {
  project = await makeTempProject({ "tenbox.yaml": "project: demo\n" });

  await runs.waitUntilReady({ name: RUNTIME_NAME, timeoutMs: 0 });
});
