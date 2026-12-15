import { afterEach, beforeEach, expect, test } from "bun:test";
import path from "node:path";
import { files } from "../infra/files.ts";
import { git } from "../infra/git.ts";
import { tenbox } from "../test/cli.ts";
import { writeTaskEvent } from "../test/helpers.ts";
import { makeTempProject, type TempProject } from "../test/tempProject.ts";
import {
  foldedTaskOf,
  foldedTryStateOf,
  RUNTIME_ADDRESS,
  RUNTIME_NAME,
  RUNTIME_SIDECAR,
} from "../test/tenport.ts";

const MANIFEST = 'project: demo\nchecks:\n  fast:\n    unit: "true"\n  full:\n    e2e: "true"\n';
const COMPOSE = 'services:\n  api:\n    build: .\n    ports:\n      - "8080:3000"\n';
const GUIDE = "# Try\nCall /health first.\n";

let project: TempProject;
let home: string;
let clone: string;
let podDir: string;
let sidecar: ReturnType<typeof Bun.serve>;
let sidecarCalls: string[];
let sha: string;

const podEnv = () => ({
  HOME: home,
  TENBOX_ADDRESS: RUNTIME_ADDRESS,
  TENBOX_SIDECAR: `http://localhost:${sidecar.port}`,
});
const inPod = (args: string[]) => tenbox(args, podDir, podEnv());

beforeEach(async () => {
  project = await makeTempProject({
    "tenbox.yaml": MANIFEST,
    "compose.yaml": COMPOSE,
    "docs/try.md": GUIDE,
  });
  home = path.join(project.root, "home");
  clone = path.join(home, "repo");
  podDir = path.join(home, "try");
  await files.mkdir(podDir);
  await git.run(["clone", "-q", project.mainDir, clone], project.root);
  sha = await git.run(["rev-parse", "HEAD"], clone);
  sidecarCalls = [];
  sidecar = Bun.serve({
    port: 0,
    fetch: async (request) => {
      const { pathname } = new URL(request.url);
      sidecarCalls.push(`${request.method} ${pathname}`);
      if (request.method === "POST") return new Response(null, { status: 204 });
      if (pathname === "/scenario") return Response.json({ scenario: 1 });
      return Response.json({ records: [] });
    },
  });
  writeTaskEvent(project.tenport, {
    id: "019a0000-0000-7000-8000-0000000000w1",
    type: "try.written",
    scenarios: ["s1"],
  });
  writeTaskEvent(project.tenport, {
    id: "019a0000-0000-7000-8000-00000000ga7e",
    type: "gate.passed",
    sha,
  });
  project.tenport.setFoldedTask((stored) =>
    foldedTaskOf({
      step: "try",
      sha,
      gaps: [],
      state: { runs_on: "cluster", ...foldedTryStateOf(stored) },
    }),
  );
});

afterEach(async () => {
  sidecar.stop(true);
  await project.remove();
});

test("try show in a try agent pod takes the addresses from the env and reads the files from the clone", async () => {
  const run = await inPod(["try", "show", "T-1"]);

  expect(run.json).toEqual({
    ok: true,
    task: "T-1",
    worktree: clone,
    scenarios: ["s1"],
    address: RUNTIME_ADDRESS,
    sidecar: `http://localhost:${sidecar.port}`,
    database: null,
    guide: GUIDE,
  });
});

test("try scenario in a try agent pod calls the sidecar of the env and try logs prints no lines", async () => {
  const started = await inPod(["try", "scenario", "T-1", "1", "--start"]);
  const logs = await inPod(["try", "logs", "T-1"]);

  expect(started.json).toMatchObject({ ok: true, scenario: 1 });
  expect(sidecarCalls).toContain("POST /scenario");
  expect(logs.json).toMatchObject({ ok: true, lines: [] });
});

test("try done in a try agent pod sends the events, removes the project runtime and starts no next step", async () => {
  writeTaskEvent(project.tenport, {
    id: "019a0000-0000-7000-8000-00000000rep1",
    type: "try.scenario_finished",
    sha,
    scenario: 1,
    text: "s1",
    ok: true,
    errors: [],
  });
  project.tenport.requests().length = 0;

  const done = await inPod(["try", "done", "T-1"]);

  expect(done.json).toEqual({ ok: true, task: "T-1", runtime: RUNTIME_NAME });
  const stored = project.tenport.storedEvents.map((event) => event.type);
  expect(stored).toContain("try.finished");
  const sent = project.tenport.requests().map((request) => `${request.method} ${request.path}`);
  expect(sent).toContain(`DELETE /runs/${RUNTIME_NAME}`);
  expect(sent).not.toContain("POST /runs");
  expect(RUNTIME_SIDECAR).toContain(RUNTIME_NAME);
});
