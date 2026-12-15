import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { TRY_SIDECAR } from "../../domain/compose.ts";
import type { NextStep } from "../../domain/events.ts";
import type { TaskId } from "../../domain/ids.ts";
import { tries } from "../application/tries.ts";
import { files } from "../infra/files.ts";
import { git } from "../infra/git.ts";
import { type FakeClaude, failureCodes, makeFakeClaude, tenbox } from "../test/cli.ts";
import { fakeDocker } from "../test/fakeTools.ts";
import { writeTaskEvent } from "../test/helpers.ts";
import { makeTempProject, type TempProject } from "../test/tempProject.ts";
import { foldedTaskOf, foldedTryStateOf } from "../test/tenport.ts";

let project: TempProject;
let taskWorktree: string;

const MANIFEST = 'project: demo\nchecks:\n  fast:\n    unit: "true"\n  full:\n    e2e: "true"\n';
const COMPOSE = 'services:\n  api:\n    build: .\n    ports:\n      - "8080:3000"\n';

async function setup(manifest: string = MANIFEST): Promise<void> {
  project = await makeTempProject({
    "tenbox.yaml": manifest,
    "compose.yaml": COMPOSE,
  });
  await tenbox(["start", "T-1", "--no-claude", "--no-setup"], project.mainDir);
  taskWorktree = path.join(project.wtRoot, "demo", "T-1");
}

let sidecar: ReturnType<typeof Bun.serve> | undefined;

afterEach(async () => {
  sidecar?.stop(true);
  sidecar = undefined;
  await project.remove();
});

async function databaseAnswer(request: Request, plan: unknown[]): Promise<Response> {
  const text = await request.text();
  const { sql } = JSON.parse(text);
  databaseQueries.push(String(sql));
  return Response.json({ rows: plan });
}

const PORT_CALL = ["compose", "-p", "tenbox-demo-t-1", "port", "api", "7701"];

let startedScenarios: number[] = [];

let databaseQueries: string[] = [];

interface FakeSidecarInput {
  records?: unknown[];
  logs?: string;
  plan?: unknown[];
}

function fakeSidecar(input: FakeSidecarInput = {}): string[][] {
  const { records = [], logs = "", plan = [] } = input;
  startedScenarios = [];
  databaseQueries = [];
  const server = Bun.serve({ port: 0, fetch: (request) => sidecarAnswer(request, records, plan) });
  sidecar = server;
  return fakeDocker((args) =>
    args[3] === "port" ? { stdout: `127.0.0.1:${server.port}\n` } : { stdout: logs },
  );
}

async function sidecarAnswer(
  request: Request,
  records: unknown[],
  plan: unknown[],
): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (pathname === "/db") return databaseAnswer(request, plan);
  if (pathname !== "/scenario") return Response.json({ records });
  if (request.method === "GET") return Response.json({ scenario: startedScenarios.at(-1) ?? null });
  const text = await request.text();
  startedScenarios.push(Number(JSON.parse(text).scenario));
  return new Response(null, { status: 204 });
}

test("try write --none writes try.written with the reason", async () => {
  await setup();
  const run = await tenbox(["try", "write", "T-1", "--none", "--reason", "a CLI"], taskWorktree);
  const written = { type: "try.written", project: "k7f3qa", task: "T-1", none: true };
  expect(run.exitCode).toBe(0);
  expect(run.json).toMatchObject({ ok: true, task: "T-1", event: { ...written, reason: "a CLI" } });
  const logged = project.tenport.storedEvents;
  expect(run.json.event).toEqual(logged.at(-1));
});

test("try write without --none or a reason, or another action, is a usage error", async () => {
  await setup();
  const argsList = [
    ["try", "write", "T-1", "--reason", "r"],
    ["try", "write", "T-1", "--none"],
    ["try", "list", "T-1", "--none", "--reason", "r"],
    ["try", "write", "--none", "--reason", "r"],
  ];
  const codes = await failureCodes(argsList, taskWorktree);
  expect(codes).toEqual(argsList.map(() => [2, "usage"]));
  const logged = project.tenport.storedEvents;
  expect(logged.map((event) => event.type)).toEqual(["task.started"]);
});

const eventTypes = async () => {
  const logged = project.tenport.storedEvents;
  return logged.map((event) => event.type);
};

test("try write --scenario writes try.written with the scenarios, in order", async () => {
  await setup();
  const run = await tenbox(
    ["try", "write", "T-1", "--scenario", "list the items", "--scenario", "add an item"],
    taskWorktree,
  );
  const written = {
    type: "try.written",
    task: "T-1",
    scenarios: ["list the items", "add an item"],
  };
  expect(run.exitCode).toBe(0);
  expect(run.json).toMatchObject({ ok: true, task: "T-1", event: written });
  expect(run.json.event).not.toHaveProperty("none");
  const logged = project.tenport.storedEvents;
  expect(run.json.event).toEqual(logged.at(-1));
});

test("try write refuses --scenario together with --none or --reason, and neither form", async () => {
  await setup();
  const argsList = [
    ["try", "write", "T-1", "--scenario", "s", "--none", "--reason", "r"],
    ["try", "write", "T-1", "--scenario", "s", "--none"],
    ["try", "write", "T-1", "--scenario", "s", "--reason", "r"],
    ["try", "write", "T-1"],
  ];
  const codes = await failureCodes(argsList, taskWorktree);
  expect(codes).toEqual(argsList.map(() => [2, "usage"]));
  const types = await eventTypes();
  expect(types).toEqual(["task.started"]);
});

const GATE_ID = "019a0000-0000-7000-8000-00000000ga7e";
const WRITTEN_ID = "019a0000-0000-7000-8000-0000000000w1";
const FULL_ID = "019a0000-0000-7000-8000-0000000fc4ec";

async function writeGatedState(): Promise<string> {
  const sha = await git.run(["rev-parse", "HEAD"], taskWorktree);
  writeTaskEvent(project.tenport, {
    id: WRITTEN_ID,
    type: "try.written",
    scenarios: ["s1", "s2"],
  });
  writeTaskEvent(project.tenport, { id: GATE_ID, type: "gate.passed", sha });
  const full = { id: FULL_ID, type: "check.finished", tier: "full", sha, ok: true, summary: "g" };
  writeTaskEvent(project.tenport, full);
  project.tenport.setFoldedTask((stored) =>
    foldedTaskOf({ step: stepAfterTry(stored), sha, gaps: [], state: foldedTryStateOf(stored) }),
  );
  return sha;
}

function stepAfterTry(stored: Record<string, unknown>[]): NextStep {
  if (stored.some((event) => event.type === "runtime.failed")) return "worker";
  const finished = stored.findLast((event) => event.type === "try.finished");
  if (finished === undefined) return "try";
  const finishedAt = stored.lastIndexOf(finished);
  const written = stored.slice(finishedAt).some((event) => event.type === "try.written");
  if (written) return "try";
  return finished.ok === true ? "pr-worker" : "worker";
}

async function reportScenarios(sha: string, round: string): Promise<void> {
  for (const [index, text] of ["s1", "s2"].entries()) {
    writeTaskEvent(project.tenport, {
      id: `019a0000-0000-7000-8000-00000rep${round}-${index + 1}`,
      type: "try.scenario_finished",
      sha,
      scenario: index + 1,
      text,
      ok: true,
      errors: [],
    });
  }
}

async function writeTryState(): Promise<string> {
  const sha = await writeGatedState();
  await reportScenarios(sha, "1");
  return sha;
}

async function backgroundStarts(claude: FakeClaude) {
  const calls = await claude.calls();
  return calls.filter((call) => call.args[0] === "--bg");
}

async function emptyDir(): Promise<string> {
  return await mkdtemp(path.join(os.tmpdir(), "tenbox-outside-"));
}

test("try show prints the scenarios and the address, also from a directory outside the project", async () => {
  await setup();
  await writeTryState();
  fakeSidecar();
  const outside = await emptyDir();
  try {
    const run = await tenbox(["try", "show", "T-1"], outside);
    expect(run.json).toEqual({
      ok: true,
      task: "T-1",
      worktree: taskWorktree,
      scenarios: ["s1", "s2"],
      address: "http://localhost:8080",
      sidecar: `http://127.0.0.1:${sidecar?.port}`,
      database: null,
      guide: null,
    });
  } finally {
    await files.remove(outside);
  }
});

test("try show reads the scenarios and the gate from the task state of Tenport, not from its events", async () => {
  await setup();
  const sha = await git.run(["rev-parse", "HEAD"], taskWorktree);
  project.tenport.setFoldedTask(
    foldedTaskOf({ state: { gates: [sha], try_record: { scenarios: ["s1"] } } }),
  );
  fakeSidecar();
  project.tenport.requests().length = 0;

  const run = await tenbox(["try", "show", "T-1"], taskWorktree);

  expect(run.json).toMatchObject({ ok: true, scenarios: ["s1"] });
  const paths = project.tenport.requests().map((request) => request.path);
  expect(paths).toContain("/tasks/T-1/state");
  expect(paths).not.toContain("/tasks/T-1/events");
});

test("try done takes the scenario reports from the task state of Tenport", async () => {
  await setup();
  const sha = await git.run(["rev-parse", "HEAD"], taskWorktree);
  const report = { sha, scenario: 1, ok: false, errors: ["GET /items gives 500"] };
  project.tenport.setFoldedTask(
    foldedTaskOf({
      state: {
        gates: [sha],
        try_record: { scenarios: ["s1"] },
        scenario_reports_since_gate: [report],
      },
    }),
  );
  fakeSidecar();
  const claude = await makeFakeClaude(project.root);

  await tenbox(["try", "done", "T-1"], taskWorktree, claude.env);

  const finished = project.tenport.storedEvents.filter((event) => event.type === "try.finished");
  expect(finished).toMatchObject([
    { sha, ok: false, errors: ["scenario 1 (s1): GET /items gives 500"] },
  ]);
});

test("try show and try done without a gate.passed are no-gate", async () => {
  await setup();
  const codes = await failureCodes(
    [
      ["try", "show", "T-1"],
      ["try", "done", "T-1"],
    ],
    taskWorktree,
  );
  expect(codes).toEqual([
    [1, "no-gate"],
    [1, "no-gate"],
  ]);
});

test("try done writes try.finished green, runs compose down and starts the next step", async () => {
  await setup();
  const sha = await writeTryState();
  const calls = fakeSidecar();
  const claude = await makeFakeClaude(project.root);

  const run = await tenbox(["try", "done", "T-1"], taskWorktree, claude.env);

  expect(run.json).toMatchObject({ ok: true, step: "pr-worker", agent: { state: "started" } });
  const logged = project.tenport.storedEvents;
  expect(logged.filter((event) => event.type === "try.finished")).toMatchObject([
    { sha, ok: true, errors: [] },
  ]);
  expect(calls).toEqual([
    PORT_CALL,
    ["compose", "-p", "tenbox-demo-t-1", "logs", "--no-log-prefix"],
    ["compose", "-p", "tenbox-demo-t-1", "down", "-v"],
  ]);
  const starts = await backgroundStarts(claude);
  expect(starts).toHaveLength(1);
});

test("try done with --error writes try.finished red with every error", async () => {
  await setup();
  const sha = await writeTryState();
  fakeSidecar();
  const claude = await makeFakeClaude(project.root);

  const run = await tenbox(
    ["try", "done", "T-1", "--error", "POST /items gives 500", "--error", "GET /items is empty"],
    taskWorktree,
    claude.env,
  );

  expect(run.json).toMatchObject({ ok: true, step: "worker", agent: { state: "started" } });
  const logged = project.tenport.storedEvents;
  expect(logged.filter((event) => event.type === "try.finished")).toMatchObject([
    { sha, ok: false, errors: ["POST /items gives 500", "GET /items is empty"] },
  ]);
});

test("after a red Try run, try write and next start the Try again on the same sha and try done writes a new try.finished", async () => {
  await setup();
  const sha = await writeTryState();
  fakeSidecar();
  const claude = await makeFakeClaude(project.root);
  await tenbox(
    ["try", "done", "T-1", "--error", "POST /items gives 500"],
    taskWorktree,
    claude.env,
  );

  const written = await tenbox(
    ["try", "write", "T-1", "--scenario", "s1", "--scenario", "s2"],
    taskWorktree,
    claude.env,
  );
  const next = await tenbox(["next", "T-1"], taskWorktree, claude.env);
  await reportScenarios(sha, "2");
  const done = await tenbox(["try", "done", "T-1"], taskWorktree, claude.env);

  expect(written.json).toMatchObject({ ok: true });
  expect(next.json).toMatchObject({ ok: true, step: "try", agent: { state: "started" } });
  expect(done.json).toMatchObject({ ok: true, step: "pr-worker" });
  const runs = project.tenport.storedEvents.filter((event) => event.type === "try.finished");
  expect(runs).toMatchObject([
    { sha, ok: false },
    { sha, ok: true },
  ]);
});

test("try done twice writes one try.finished for the sha", async () => {
  await setup();
  await writeTryState();
  fakeSidecar();
  const claude = await makeFakeClaude(project.root);

  await tenbox(["try", "done", "T-1", "--error", "e"], taskWorktree, claude.env);
  await tenbox(["try", "done", "T-1"], taskWorktree, claude.env);

  const types = await eventTypes();
  expect(types.filter((type) => type === "try.finished")).toHaveLength(1);
});

test("next on the step try starts the project from the compose.yaml with the image, then the try agent", async () => {
  await setup();
  const sha = await writeTryState();
  const calls = fakeSidecar();
  const claude = await makeFakeClaude(project.root);

  const run = await tenbox(["next", "T-1"], taskWorktree, claude.env);

  expect(run.json).toMatchObject({ ok: true, step: "try", agent: { state: "started" } });
  expect(calls).toHaveLength(2);
  const [call] = calls.slice(1);
  expect(call?.slice(0, 3)).toEqual(["compose", "-p", "tenbox-demo-t-1"]);
  expect(call?.slice(3, 4)).toEqual(["-f"]);
  expect(call?.slice(5)).toEqual(["up", "-d", "--wait"]);
  const composeFile = call?.[4] ?? "";
  const written = await files.read(composeFile);
  expect(JSON.parse(written ?? "")).toEqual({
    services: {
      api: { image: `demo:${sha}`, ports: ["8080:7700", "127.0.0.1::7701"] },
      "try-sidecar": {
        image: TRY_SIDECAR.image,
        network_mode: "service:api",
        command: expect.arrayContaining(["--project", "127.0.0.1:3000"]),
      },
    },
  });
  const starts = await backgroundStarts(claude);
  expect(starts).toHaveLength(1);
  const [start] = starts;
  expect(start?.cwd).not.toContain(taskWorktree);
  const startDirExists = await files.isDir(start?.cwd ?? "");
  expect(startDirExists).toBe(true);
  expect(start?.cwd).toBe(path.join(project.tenboxHome, "try", "k7f3qa-T-1"));
  expect(start?.args).toContain("tenbox:try");
  expect(start?.args.at(-1)).toContain("http://localhost:8080");
  expect(start?.args.at(-1)).toContain("tenbox try show T-1");
});

test("next on the step try takes the compose project of the task down with its volumes before it starts, and empties the try dir", async () => {
  await setup();
  await writeTryState();
  const calls = fakeSidecar();
  const claude = await makeFakeClaude(project.root);
  const leftover = path.join(project.tenboxHome, "try", "k7f3qa-T-1", "booking.json");
  await files.write(leftover, "Ali");

  await tenbox(["next", "T-1"], taskWorktree, claude.env);

  expect(calls).toHaveLength(2);
  expect(calls[0]).toEqual(["compose", "-p", "tenbox-demo-t-1", "down", "-v"]);
  expect(calls[1]?.[5]).toBe("up");
  const left = await files.read(leftover);
  expect(left).toBeNull();
});

async function setupWithBadCompose(): Promise<string> {
  project = await makeTempProject({
    "tenbox.yaml": MANIFEST,
    "compose.yaml": `${COMPOSE}    volumes:\n      - ./data:/data\n`,
  });
  await tenbox(["start", "T-1", "--no-claude", "--no-setup"], project.mainDir);
  taskWorktree = path.join(project.wtRoot, "demo", "T-1");
  return await writeTryState();
}

test("next on the step try with a compose.yaml outside the subset writes runtime.failed, runs down and starts a worker", async () => {
  const sha = await setupWithBadCompose();
  const calls = fakeSidecar();
  const claude = await makeFakeClaude(project.root);

  const run = await tenbox(["next", "T-1"], taskWorktree, claude.env);

  expect(run.exitCode).toBe(0);
  expect(run.json).toMatchObject({ ok: true, step: "worker", agent: { state: "started" } });
  const logged = project.tenport.storedEvents;
  const failed = logged.filter((event) => event.type === "runtime.failed");
  expect(failed).toMatchObject([
    { sha, reason: expect.stringContaining("compose.yaml is not supported") },
  ]);
  expect(logged.some((event) => event.type === "try.finished")).toBe(false);
  expect(calls).toEqual([["compose", "-p", "tenbox-demo-t-1", "down", "-v"]]);
  const starts = await backgroundStarts(claude);
  expect(starts).toHaveLength(1);
  expect(starts[0]?.args).toContain("tenbox:worker");
  expect(starts[0]?.args).not.toContain("tenbox:try");
});

test("next on the step try when docker fails writes runtime.failed with its reason and still starts a worker", async () => {
  await setup();
  const sha = await writeTryState();
  fakeDocker(() => ({ exitCode: 1, stderr: "Cannot connect to the Docker daemon" }));
  const claude = await makeFakeClaude(project.root);

  const run = await tenbox(["next", "T-1"], taskWorktree, claude.env);

  expect(run.json).toMatchObject({ ok: true, step: "worker", agent: { state: "started" } });
  const logged = project.tenport.storedEvents;
  expect(logged.filter((event) => event.type === "runtime.failed")).toMatchObject([
    { sha, reason: expect.stringContaining("Cannot connect to the Docker daemon") },
  ]);
});

test("next on the step try twice after a runtime.failed starts a worker again and writes no second one", async () => {
  await setupWithBadCompose();
  fakeSidecar();
  const claude = await makeFakeClaude(project.root);

  await tenbox(["next", "T-1"], taskWorktree, claude.env);
  const again = await tenbox(["next", "T-1"], taskWorktree, claude.env);

  expect(again.json).toMatchObject({ step: "worker" });
  const types = await eventTypes();
  expect(types.filter((type) => type === "runtime.failed")).toHaveLength(1);
});

test("next on the step try twice keeps one try directory under the Tenbox home", async () => {
  await setup();
  await writeTryState();
  fakeSidecar();
  const claude = await makeFakeClaude(project.root);

  await tenbox(["next", "T-1"], taskWorktree, claude.env);
  await tenbox(["next", "T-1"], taskWorktree, claude.env);

  const tryDirs = await files.list(path.join(project.tenboxHome, "try"));
  expect(tryDirs).toHaveLength(1);
});

test("try done keeps the try directory, also when it runs twice", async () => {
  await setup();
  await writeTryState();
  fakeSidecar();
  const claude = await makeFakeClaude(project.root);
  await tenbox(["next", "T-1"], taskWorktree, claude.env);
  const [start] = await backgroundStarts(claude);
  const tryDir = start?.cwd ?? "";

  await tenbox(["try", "done", "T-1"], taskWorktree, claude.env);
  await tenbox(["try", "done", "T-1"], taskWorktree, claude.env);

  const tryDirExists = await files.isDir(tryDir);
  expect(tryDirExists).toBe(true);
});

test("try done run from the try directory starts the next step and keeps the directory, so the shell of the try agent keeps its working directory", async () => {
  await setup();
  await writeTryState();
  fakeSidecar();
  const claude = await makeFakeClaude(project.root);
  await tenbox(["next", "T-1"], taskWorktree, claude.env);
  const [tryStart] = await backgroundStarts(claude);
  const tryDir = tryStart?.cwd ?? "";

  const run = await tenbox(["try", "done", "T-1"], tryDir, claude.env);

  expect(run.json).toMatchObject({ ok: true, step: "pr-worker", agent: { state: "started" } });
  const starts = await backgroundStarts(claude);
  expect(starts).toHaveLength(2);
  const tryDirExists = await files.isDir(tryDir);
  expect(tryDirExists).toBe(true);
});

test("try done starts the next step while its own try agent session still runs", async () => {
  await setup();
  await writeTryState();
  fakeSidecar();
  const claude = await makeFakeClaude(project.root);
  await tenbox(["next", "T-1"], taskWorktree, claude.env);
  const [tryStart] = await backgroundStarts(claude);
  const tryDir = tryStart?.cwd ?? "";
  const real = await files.realPath(tryDir);
  await claude.setSessions([{ id: "bg2", cwd: real, kind: "background", startedAt: 1, pid: 12 }]);

  const run = await tenbox(["try", "done", "T-1"], tryDir, claude.env);

  expect(run.json).toMatchObject({ ok: true, step: "pr-worker", agent: { state: "started" } });
});

test("try done after a new gate at the same sha writes a second try.finished", async () => {
  await setup();
  const sha = await writeTryState();
  fakeSidecar();
  const claude = await makeFakeClaude(project.root);

  await tenbox(["try", "done", "T-1", "--error", "e1"], taskWorktree, claude.env);
  writeTaskEvent(project.tenport, {
    id: "019a0000-0000-7000-8000-0000000gate2",
    type: "gate.passed",
    sha,
  });
  await reportScenarios(sha, "2");
  await tenbox(["try", "done", "T-1", "--error", "e2"], taskWorktree, claude.env);

  const logged = project.tenport.storedEvents;
  expect(logged.filter((event) => event.type === "try.finished")).toMatchObject([
    { sha, ok: false, errors: ["e1"] },
    { sha, ok: false, errors: ["e2"] },
  ]);
});

const DATABASE_MANIFEST = `${MANIFEST}try:\n  database:\n    service: api\n    path: /data/app.db\n`;

async function setupWithDatabase(): Promise<void> {
  project = await makeTempProject({
    "tenbox.yaml": DATABASE_MANIFEST,
    "compose.yaml": COMPOSE,
  });
  await tenbox(["start", "T-1", "--no-claude", "--no-setup"], project.mainDir);
  taskWorktree = path.join(project.wtRoot, "demo", "T-1");
}

test("try show prints the database of the manifest, and null without one", async () => {
  await setupWithDatabase();
  await writeTryState();
  fakeSidecar();
  const run = await tenbox(["try", "show", "T-1"], taskWorktree);
  expect(run.json).toMatchObject({ database: { service: "api", path: "/data/app.db" } });
});

test("try show prints the database of the tenbox.yaml at the sha, not of the main checkout", async () => {
  await setup();
  await Bun.write(path.join(taskWorktree, "tenbox.yaml"), DATABASE_MANIFEST);
  await git.run(["commit", "-am", "name the try database"], taskWorktree);
  await writeTryState();
  fakeSidecar();
  const run = await tenbox(["try", "show", "T-1"], taskWorktree);
  expect(run.json).toMatchObject({ database: { service: "api", path: "/data/app.db" } });
});

test("try show prints database null when the manifest has no try database", async () => {
  await setup();
  await writeTryState();
  fakeSidecar();
  const run = await tenbox(["try", "show", "T-1"], taskWorktree);
  expect(run.json).toMatchObject({ database: null });
});

test("try logs prints the log lines of the project, and only the newer ones with --since", async () => {
  await setup();
  await writeTryState();
  const calls = fakeSidecar({ logs: '{"level":"INFO"}\n{"level":"WARN"}\n' });
  const run = await tenbox(["try", "logs", "T-1"], taskWorktree);
  expect(run.json).toEqual({
    ok: true,
    task: "T-1",
    lines: ['{"level":"INFO"}', '{"level":"WARN"}'],
  });
  await tenbox(["try", "logs", "T-1", "--since", "2m"], taskWorktree);
  const logCalls = calls.filter((args) => args[3] === "logs");
  expect(logCalls).toEqual([
    ["compose", "-p", "tenbox-demo-t-1", "logs", "--no-log-prefix"],
    ["compose", "-p", "tenbox-demo-t-1", "logs", "--no-log-prefix", "--since", "2m"],
  ]);
});

const GUIDE = "# Try\n\nUse the token tbx_try.\n";

test("try show prints the guide, docs/try.md at the sha of the last gate.passed", async () => {
  project = await makeTempProject({
    "tenbox.yaml": MANIFEST,
    "compose.yaml": COMPOSE,
    "docs/try.md": GUIDE,
  });
  await tenbox(["start", "T-1", "--no-claude", "--no-setup"], project.mainDir);
  taskWorktree = path.join(project.wtRoot, "demo", "T-1");
  await writeTryState();
  fakeSidecar();
  await Bun.write(path.join(taskWorktree, "docs", "try.md"), "# Changed after the gate\n");
  const run = await tenbox(["try", "show", "T-1"], taskWorktree);
  expect(run.json).toMatchObject({ ok: true, guide: GUIDE });
});

async function lastLogged() {
  const logged = project.tenport.storedEvents;
  return logged.at(-1);
}

test("try logs records try.logs_read with its since and its lines", async () => {
  await setup();
  const sha = await writeTryState();
  fakeSidecar({ logs: '{"level":"INFO"}\n' });
  await tenbox(["try", "logs", "T-1"], taskWorktree);
  const first = await lastLogged();
  expect(first).toMatchObject({
    type: "try.logs_read",
    sha,
    since: null,
    lines: ['{"level":"INFO"}'],
    scenario: null,
  });
  await tenbox(["try", "scenario", "T-1", "2", "--start"], taskWorktree);
  await tenbox(["try", "logs", "T-1", "--since", "2m"], taskWorktree);
  const second = await lastLogged();
  expect(second).toMatchObject({ type: "try.logs_read", since: "2m", scenario: 2 });
});

test("try scenario --start starts the scenario on the try sidecar and writes no event", async () => {
  await setup();
  await writeGatedState();
  fakeSidecar();
  const before = await eventTypes();

  const run = await tenbox(["try", "scenario", "T-1", "2", "--start"], taskWorktree);

  expect(run.exitCode).toBe(0);
  expect(run.json).toEqual({ ok: true, task: "T-1", scenario: 2 });
  expect(startedScenarios).toEqual([2]);
  const after = await eventTypes();
  expect(after).toEqual(before);
});

test("try scenario --start takes the number of a written scenario and no --error", async () => {
  await setup();
  await writeGatedState();
  fakeSidecar();
  const argsList = [
    ["try", "scenario", "T-1", "3", "--start"],
    ["try", "scenario", "T-1", "1", "--start", "--error", "e"],
  ];
  const codes = await failureCodes(argsList, taskWorktree);
  expect(codes).toEqual(argsList.map(() => [2, "usage"]));
  expect(startedScenarios).toEqual([]);
});

test("try scenario with no record of its own is scenario-without-records and writes no report", async () => {
  await setup();
  await writeGatedState();
  fakeSidecar({ records: [callRecord({ scenario: null }), queryRecord({ scenario: 2 })] });

  const run = await tenbox(["try", "scenario", "T-1", "1"], taskWorktree);

  expect(run.exitCode).toBe(1);
  expect(run.json).toMatchObject({
    ok: false,
    code: "scenario-without-records",
    details: { scenario: 1 },
  });
  const types = await eventTypes();
  expect(types).not.toContain("try.scenario_finished");
  expect(types.filter((type) => type === "try.call_made")).toHaveLength(1);
});

test("try scenario counts a log read made while the scenario was started as its record", async () => {
  await setup();
  await writeGatedState();
  fakeSidecar();
  await tenbox(["try", "scenario", "T-1", "1", "--start"], taskWorktree);
  await tenbox(["try", "logs", "T-1"], taskWorktree);

  const run = await tenbox(["try", "scenario", "T-1", "1"], taskWorktree);

  expect(run.json).toMatchObject({ ok: true, event: { scenario: 1 } });
});

test("try scenario records try.scenario_finished with the text of the scenario and its errors", async () => {
  await setup();
  const sha = await writeGatedState();
  fakeSidecar({
    records: [
      callRecord({ scenario: 1 }),
      callRecord({ scenario: 2, started_at: "2026-12-08T11:54:50Z" }),
    ],
  });
  const green = await tenbox(["try", "scenario", "T-1", "1"], taskWorktree);
  expect(green.json).toMatchObject({
    ok: true,
    event: { type: "try.scenario_finished", sha, scenario: 1, text: "s1", ok: true, errors: [] },
  });
  const red = await tenbox(
    ["try", "scenario", "T-1", "2", "--error", "GET /items gives 500"],
    taskWorktree,
  );
  expect(red.json).toMatchObject({
    event: { scenario: 2, text: "s2", ok: false, errors: ["GET /items gives 500"] },
  });
});

test("try scenario takes the number of a written scenario", async () => {
  await setup();
  await writeGatedState();
  const argsList = [
    ["try", "scenario", "T-1", "3"],
    ["try", "scenario", "T-1", "0"],
    ["try", "scenario", "T-1", "one"],
    ["try", "scenario", "T-1"],
  ];
  const codes = await failureCodes(argsList, taskWorktree);
  expect(codes).toEqual(argsList.map(() => [2, "usage"]));
});

test("try done with a scenario that has no report is unreported-scenarios and writes no try.finished", async () => {
  await setup();
  await writeGatedState();
  const calls = fakeSidecar({ records: [callRecord({ scenario: 1 })] });
  await tenbox(["try", "scenario", "T-1", "1"], taskWorktree);
  calls.length = 0;

  const run = await tenbox(["try", "done", "T-1"], taskWorktree);

  expect(run.exitCode).toBe(1);
  expect(run.json).toMatchObject({
    ok: false,
    code: "unreported-scenarios",
    details: { scenarios: [2] },
  });
  const types = await eventTypes();
  expect(types).not.toContain("try.finished");
  expect(calls).toEqual([]);
});

test("try done writes the errors of the scenario reports, the last report of a scenario counting", async () => {
  await setup();
  const sha = await writeGatedState();
  fakeSidecar({
    records: [callRecord(), callRecord({ scenario: 2, started_at: "2026-12-08T11:54:50Z" })],
  });
  const claude = await makeFakeClaude(project.root);
  await tenbox(["try", "scenario", "T-1", "1", "--error", "first look"], taskWorktree);
  await tenbox(["try", "scenario", "T-1", "1"], taskWorktree);
  await tenbox(["try", "scenario", "T-1", "2", "--error", "POST /items gives 500"], taskWorktree);

  await tenbox(
    ["try", "done", "T-1", "--error", "the server wrote an ERROR"],
    taskWorktree,
    claude.env,
  );

  const logged = project.tenport.storedEvents;
  expect(logged.filter((event) => event.type === "try.finished")).toMatchObject([
    {
      sha,
      ok: false,
      errors: ["scenario 2 (s2): POST /items gives 500", "the server wrote an ERROR"],
    },
  ]);
});

const STARTED = "2026-12-08T11:54:46.254008376Z";

function callRecord(fields: Record<string, unknown> = {}) {
  return {
    kind: "call",
    method: "POST",
    path: "/items",
    body: { name: "a" },
    status: 201,
    answer: { items: [1] },
    started_at: STARTED,
    duration_ms: 3,
    scenario: 1,
    ...fields,
  };
}

function queryRecord(fields: Record<string, unknown> = {}) {
  const started_at = "2026-12-08T11:54:47.1Z";
  return {
    kind: "query",
    sql: "select 1",
    rows: [{ 1: 1 }],
    started_at,
    duration_ms: 1,
    scenario: 1,
    ...fields,
  };
}

async function loggedRecords() {
  const logged = project.tenport.storedEvents;
  return logged.filter(
    (event) => event.type === "try.call_made" || event.type === "try.db_queried",
  );
}

test("try scenario sends the new records of the try sidecar before its report, each once", async () => {
  await setup();
  const sha = await writeGatedState();
  const records: unknown[] = [callRecord(), queryRecord()];
  fakeSidecar({ records });

  await tenbox(["try", "scenario", "T-1", "1"], taskWorktree);
  records.push(
    queryRecord({
      sql: "select x",
      rows: undefined,
      error: "no such column: x",
      started_at: "2026-12-08T11:54:48Z",
      scenario: 2,
    }),
  );
  await tenbox(["try", "scenario", "T-1", "2"], taskWorktree);

  const logged = project.tenport.storedEvents;
  const types = logged
    .map((event) => event.type)
    .filter((type) => typeof type === "string" && type.startsWith("try."));
  expect(types).toEqual([
    "try.written",
    "try.call_made",
    "try.db_queried",
    "try.scenario_finished",
    "try.db_queried",
    "try.scenario_finished",
  ]);
  const recorded = await loggedRecords();
  expect(recorded).toMatchObject([
    {
      sha,
      method: "POST",
      path: "/items",
      body: '{"name":"a"}',
      status: 201,
      answer: { items: [1] },
      started_at: STARTED,
      duration_ms: 3,
      scenario: 1,
    },
    { sha, sql: "select 1", rows: [{ 1: 1 }], duration_ms: 1, scenario: 1 },
    { sha, sql: "select x", rows: [], error: "no such column: x", scenario: 2 },
  ]);
});

test("a call record keeps an answer that is not JSON as text and cuts a large one to 64 KiB", async () => {
  await setup();
  await writeGatedState();
  const large = "a".repeat(70 * 1024);
  fakeSidecar({
    records: [
      callRecord({ body: null, status: 404, answer: "not found" }),
      callRecord({ answer: large, started_at: "2026-12-08T11:54:49Z" }),
    ],
  });

  await tenbox(["try", "scenario", "T-1", "1"], taskWorktree);

  const [notFound, cut] = await loggedRecords();
  expect(notFound).toMatchObject({ body: null, status: 404, answer: "not found" });
  expect(notFound).not.toHaveProperty("truncated");
  expect(cut).toMatchObject({ truncated: true, answer: "a".repeat(64 * 1024) });
});

test("try done sends the records left after the last scenario report", async () => {
  await setup();
  await writeTryState();
  fakeSidecar({ records: [callRecord()] });
  const claude = await makeFakeClaude(project.root);

  await tenbox(["try", "done", "T-1"], taskWorktree, claude.env);

  const logged = project.tenport.storedEvents;
  const types = logged.map((event) => event.type);
  expect(types.indexOf("try.call_made")).toBeLessThan(types.indexOf("try.finished"));
});

test("a call record gets its request_id and the log lines of its request", async () => {
  await setup();
  await writeGatedState();
  const error = '{"level":"ERROR","span":{"request_id":"r-1"}}';
  const warning = '{"level":"WARN","span":{"request_id":"r-2"}}';
  fakeSidecar({
    records: [
      callRecord({ request_id: "r-1" }),
      callRecord({ request_id: "r-2", started_at: "2026-12-08T11:54:49Z" }),
    ],
    logs: `${error}\n{"level":"INFO"}\nnot json\n${warning}\n`,
  });

  await tenbox(["try", "scenario", "T-1", "1"], taskWorktree);

  const [first, second] = await loggedRecords();
  expect(first).toMatchObject({ request_id: "r-1", logs: [error] });
  expect(second).toMatchObject({ request_id: "r-2", logs: [warning] });
});

test("a call record of a sidecar without request ids gets no request_id and no logs", async () => {
  await setup();
  await writeGatedState();
  fakeSidecar({ records: [callRecord()], logs: '{"level":"INFO"}\n' });

  await tenbox(["try", "scenario", "T-1", "1"], taskWorktree);

  const [call] = await loggedRecords();
  expect(call).not.toHaveProperty("request_id");
  expect(call).not.toHaveProperty("logs");
});

test("try done records the whole log as a try.logs_read with no scenario, before try.finished", async () => {
  await setup();
  await writeTryState();
  fakeSidecar({ records: [], logs: '{"level":"INFO"}\n{"level":"WARN"}\n' });
  const claude = await makeFakeClaude(project.root);

  await tenbox(["try", "done", "T-1"], taskWorktree, claude.env);

  const logged = project.tenport.storedEvents;
  const types = logged.map((event) => event.type);
  const read = logged.findLast((event) => event.type === "try.logs_read");
  expect(read).toMatchObject({
    since: null,
    scenario: null,
    lines: ['{"level":"INFO"}', '{"level":"WARN"}'],
  });
  expect(types.lastIndexOf("try.logs_read")).toBeLessThan(types.indexOf("try.finished"));
});

test("try scenario when the try sidecar does not answer is try-records and writes no report", async () => {
  await setup();
  await writeGatedState();
  fakeSidecar();
  sidecar?.stop(true);

  const run = await tenbox(["try", "scenario", "T-1", "1"], taskWorktree);

  expect(run.json).toMatchObject({ ok: false, code: "try-records" });
  const types = await eventTypes();
  expect(types).not.toContain("try.scenario_finished");
});

const STARTED_LATER = "2026-12-08T11:54:49Z";

function logLine(level: string, message: string, requestId?: string): string {
  const span = requestId === undefined ? {} : { span: { request_id: requestId } };
  return JSON.stringify({ level, fields: { message }, ...span });
}

test("try scenario adds the ERROR lines of its own calls to its errors and their WARN lines to its warnings", async () => {
  await setup();
  await writeGatedState();
  fakeSidecar({
    records: [
      callRecord({ request_id: "r-1" }),
      callRecord({ request_id: "r-2", scenario: 2, started_at: STARTED_LATER }),
    ],
    logs: [
      logLine("ERROR", "insert failed", "r-1"),
      logLine("WARN", "slow", "r-1"),
      logLine("INFO", "request", "r-1"),
      logLine("ERROR", "of scenario 2", "r-2"),
    ].join("\n"),
  });

  const run = await tenbox(["try", "scenario", "T-1", "1"], taskWorktree);

  expect(run.json).toMatchObject({
    event: {
      scenario: 1,
      ok: false,
      errors: ["log ERROR in POST /items: insert failed"],
      warnings: ["log WARN in POST /items: slow"],
    },
  });
});

test("try scenario keeps the errors of the try agent before the log errors", async () => {
  await setup();
  await writeGatedState();
  fakeSidecar({
    records: [callRecord({ request_id: "r-1" })],
    logs: logLine("ERROR", "insert failed", "r-1"),
  });

  const run = await tenbox(["try", "scenario", "T-1", "1", "--error", "gives 500"], taskWorktree);

  expect(run.json).toMatchObject({
    event: { errors: ["gives 500", "log ERROR in POST /items: insert failed"], warnings: [] },
  });
});

test("try done adds the log lines of no reported scenario to try.finished, and the warnings of the reports", async () => {
  await setup();
  const sha = await writeGatedState();
  const panic = "thread 'tokio-runtime-worker' panicked at src/runs.rs:42:5:";
  fakeSidecar({
    records: [
      callRecord({ request_id: "r-1" }),
      callRecord({ request_id: "r-2", scenario: 2, started_at: STARTED_LATER }),
      callRecord({ request_id: "r-0", scenario: null, started_at: "2026-12-08T11:54:40Z" }),
    ],
    logs: [
      logLine("WARN", "slow", "r-1"),
      logLine("ERROR", "before the start", "r-0"),
      logLine("WARN", "buildkit is not ready"),
      logLine("ERROR", "not through the sidecar", "r-9"),
      panic,
    ].join("\n"),
  });
  const claude = await makeFakeClaude(project.root);
  await tenbox(["try", "scenario", "T-1", "1"], taskWorktree);
  await tenbox(["try", "scenario", "T-1", "2"], taskWorktree);

  await tenbox(["try", "done", "T-1"], taskWorktree, claude.env);

  const logged = project.tenport.storedEvents;
  expect(logged.filter((event) => event.type === "try.finished")).toMatchObject([
    {
      sha,
      ok: false,
      errors: [
        "log ERROR in POST /items: before the start",
        "log ERROR: not through the sidecar",
        `panic: ${panic}`,
      ],
      warnings: [
        "scenario 1 (s1): log WARN in POST /items: slow",
        "log WARN: buildkit is not ready",
      ],
    },
  ]);
});

test("try done with only WARN lines is green and keeps them as warnings", async () => {
  await setup();
  await writeTryState();
  fakeSidecar({ logs: logLine("WARN", "buildkit is not ready") });
  const claude = await makeFakeClaude(project.root);

  await tenbox(["try", "done", "T-1"], taskWorktree, claude.env);

  const logged = project.tenport.storedEvents;
  expect(logged.filter((event) => event.type === "try.finished")).toMatchObject([
    { ok: true, errors: [], warnings: ["log WARN: buildkit is not ready"] },
  ]);
});

test("try scenario warns about a query that one call of the scenario runs three times or more", async () => {
  await setup();
  await writeGatedState();
  const query = JSON.stringify({
    level: "DEBUG",
    fields: { summary: "select * from runs where project = ?", "db.statement": "" },
    span: { request_id: "r-1" },
  });
  fakeSidecar({
    records: [callRecord({ request_id: "r-1" })],
    logs: [query, query, query].join("\n"),
  });

  const run = await tenbox(["try", "scenario", "T-1", "1"], taskWorktree);

  expect(run.json).toMatchObject({
    event: {
      ok: true,
      warnings: ["N+1 in POST /items: select * from runs where project = ? ran 3 times"],
    },
  });
});

function queryLogLine(summary: string, requestId: string): string {
  return JSON.stringify({
    level: "DEBUG",
    fields: { summary, "db.statement": "" },
    span: { request_id: requestId },
  });
}

test("try scenario asks the plan of each query with a where of its calls and warns about a whole table read", async () => {
  await setupWithDatabase();
  await writeGatedState();
  const byName = "select id from items where name = ?";
  fakeSidecar({
    records: [callRecord({ request_id: "r-1" })],
    logs: [queryLogLine(byName, "r-1"), queryLogLine("select id from items", "r-1")].join("\n"),
    plan: [{ detail: "SCAN items" }],
  });

  const run = await tenbox(["try", "scenario", "T-1", "1"], taskWorktree);

  expect(databaseQueries).toEqual([`/* tenbox */ EXPLAIN QUERY PLAN ${byName}`]);
  expect(run.json).toMatchObject({
    event: {
      ok: true,
      warnings: [`SCAN in POST /items: ${byName} reads the whole table items`],
    },
  });
});

test("try scenario gives no plan warning for a query that uses an index", async () => {
  await setupWithDatabase();
  await writeGatedState();
  fakeSidecar({
    records: [callRecord({ request_id: "r-1" })],
    logs: queryLogLine("select id from items where id = ?", "r-1"),
    plan: [{ detail: "SEARCH items USING INTEGER PRIMARY KEY (rowid=?)" }],
  });

  const run = await tenbox(["try", "scenario", "T-1", "1"], taskWorktree);

  expect(run.json).toMatchObject({ event: { warnings: [] } });
});

test("a query record marked by Tenbox is no Try record and no record of a scenario", async () => {
  await setup();
  await writeGatedState();
  const marked = queryRecord({ sql: "/* tenbox */ EXPLAIN QUERY PLAN select 1" });
  fakeSidecar({ records: [marked] });

  const run = await tenbox(["try", "scenario", "T-1", "1"], taskWorktree);

  expect(run.exitCode).toBe(1);
  expect(run.json).toMatchObject({ code: "scenario-without-records" });
  const recorded = await loggedRecords();
  expect(recorded).toEqual([]);
});

test("try scenario asks no plan when the manifest has no try database", async () => {
  await setup();
  await writeGatedState();
  fakeSidecar({
    records: [callRecord({ request_id: "r-1" })],
    logs: queryLogLine("select id from items where name = ?", "r-1"),
    plan: [{ detail: "SCAN items" }],
  });

  const run = await tenbox(["try", "scenario", "T-1", "1"], taskWorktree);

  expect(databaseQueries).toEqual([]);
  expect(run.json).toMatchObject({ event: { warnings: [] } });
});

const CODE_MANIFEST = `${MANIFEST}try:\n  code:\n    - "src/**"\n    - Cargo.toml\n`;

async function commitFile(file: string): Promise<void> {
  const target = path.join(taskWorktree, file);
  await files.write(target, "changed\n");
  await git.run(["add", "-A"], taskWorktree);
  await git.run(["commit", "-m", `change ${file}`], taskWorktree);
}

const writeNone = () =>
  tenbox(["try", "write", "T-1", "--none", "--reason", "a CLI"], taskWorktree);

test("try write --none is refused with try-needed, naming the files, when a try.code file changed", async () => {
  await setup(CODE_MANIFEST);
  await commitFile("src/api/routes.rs");
  await commitFile("docs/notes.md");
  const run = await writeNone();
  expect(run.exitCode).toBe(1);
  expect(run.json).toMatchObject({ ok: false, code: "try-needed" });
  expect(run.json.error).toContain("src/api/routes.rs");
  expect(run.json.error).not.toContain("docs/notes.md");
  const types = await eventTypes();
  expect(types).toEqual(["task.started"]);
});

test("try write --none is refused for an uncommitted try.code file", async () => {
  await setup(CODE_MANIFEST);
  await files.write(path.join(taskWorktree, "Cargo.toml"), "[package]\n");
  const run = await writeNone();
  expect(run.json).toMatchObject({ ok: false, code: "try-needed" });
  expect(run.json.error).toContain("Cargo.toml");
});

test("try write --none is accepted when only a file outside try.code changed", async () => {
  await setup(CODE_MANIFEST);
  await commitFile("docs/notes.md");
  await commitFile("tests/api.rs");
  const run = await writeNone();
  expect(run.json).toMatchObject({ ok: true });
});

test("try write --none is accepted when the manifest has no try.code", async () => {
  await setup(`${MANIFEST}try: {}\n`);
  await commitFile("src/api/routes.rs");
  const run = await writeNone();
  expect(run.json).toMatchObject({ ok: true });
});

describe("a project with try.runtime none", () => {
  const NO_RUNTIME_MANIFEST = `${MANIFEST}try:\n  runtime: none\n`;

  async function setupWithoutRuntime(): Promise<string[][]> {
    project = await makeTempProject({ "tenbox.yaml": NO_RUNTIME_MANIFEST });
    await tenbox(["start", "T-1", "--no-claude", "--no-setup"], project.mainDir);
    taskWorktree = path.join(project.wtRoot, "demo", "T-1");
    return fakeDocker();
  }

  test("next on the step try starts the try agent with the task worktree and runs no docker", async () => {
    const calls = await setupWithoutRuntime();
    await writeTryState();
    const claude = await makeFakeClaude(project.root);

    const run = await tenbox(["next", "T-1"], taskWorktree, claude.env);

    expect(run.json).toMatchObject({ ok: true, step: "try", agent: { state: "started" } });
    expect(calls).toEqual([]);
    const [start] = await backgroundStarts(claude);
    expect(start?.cwd).toBe(path.join(project.tenboxHome, "try", "k7f3qa-T-1"));
    expect(start?.args).toContain("tenbox:try");
    expect(start?.args.at(-1)).toContain(taskWorktree);
    expect(start?.args.at(-1)).not.toContain("http");
    expect(project.tenport.storedEvents.map((event) => event.type)).not.toContain("runtime.failed");
  });

  test("try show prints a null address and a null sidecar and runs no docker", async () => {
    const calls = await setupWithoutRuntime();
    await writeTryState();

    const run = await tenbox(["try", "show", "T-1"], taskWorktree);

    expect(run.json).toEqual({
      ok: true,
      task: "T-1",
      worktree: taskWorktree,
      scenarios: ["s1", "s2"],
      address: null,
      sidecar: null,
      database: null,
      guide: null,
    });
    expect(calls).toEqual([]);
  });

  test("try scenario and try done write the reports and try.finished with no sidecar and no docker", async () => {
    const calls = await setupWithoutRuntime();
    const sha = await writeGatedState();
    const claude = await makeFakeClaude(project.root);

    const start = await tenbox(["try", "scenario", "T-1", "1", "--start"], taskWorktree);
    const first = await tenbox(["try", "scenario", "T-1", "1"], taskWorktree);
    const second = await tenbox(["try", "scenario", "T-1", "2", "--error", "e"], taskWorktree);
    const done = await tenbox(["try", "done", "T-1"], taskWorktree, claude.env);

    expect([start.exitCode, first.exitCode, second.exitCode, done.exitCode]).toEqual([0, 0, 0, 0]);
    const types = project.tenport.storedEvents.map((event) => event.type);
    expect(types.filter((type) => type === "try.scenario_finished")).toHaveLength(2);
    expect(project.tenport.storedEvents.filter((e) => e.type === "try.finished")).toMatchObject([
      { sha, ok: false, errors: ["scenario 2 (s2): e"] },
    ]);
    expect(calls).toEqual([]);
  });

  test("try run runs the command in the try directory and records it for the started scenario", async () => {
    await setupWithoutRuntime();
    const sha = await writeGatedState();
    await tenbox(["try", "scenario", "T-1", "2", "--start"], taskWorktree);

    const run = await tenbox(["try", "run", "T-1", "--", "pwd"], taskWorktree);

    const dir = path.join(project.tenboxHome, "try", "k7f3qa-T-1");
    expect(run.exitCode).toBe(0);
    expect(run.json).toMatchObject({ ok: true, task: "T-1", exit_code: 0, output: `${dir}\n` });
    expect(project.tenport.storedEvents.filter((e) => e.type === "try.command_run")).toMatchObject([
      { sha, command: ["pwd"], exit_code: 0, output: [dir], scenario: 2 },
    ]);
  });

  test("try run exits with the code of the command and records it with its error output", async () => {
    await setupWithoutRuntime();
    await writeGatedState();

    const run = await tenbox(
      ["try", "run", "T-1", "--", "sh", "-c", "echo out; echo bad >&2; exit 3"],
      taskWorktree,
    );

    expect(run.exitCode).toBe(3);
    expect(run.json).toMatchObject({ exit_code: 3 });
    const [event] = project.tenport.storedEvents.filter((e) => e.type === "try.command_run");
    expect(event).toMatchObject({ exit_code: 3, scenario: null });
    expect(event?.output).toEqual(expect.arrayContaining(["out", "bad"]));
    expect(typeof event?.started_at).toBe("string");
    expect(typeof event?.duration_ms).toBe("number");
  });

  test("try run cuts the output of the record to 50 lines and marks it truncated", async () => {
    await setupWithoutRuntime();
    await writeGatedState();

    await tenbox(["try", "run", "T-1", "--", "seq", "1", "80"], taskWorktree);

    const [event] = project.tenport.storedEvents.filter((e) => e.type === "try.command_run");
    expect(event?.output).toHaveLength(50);
    expect(event?.truncated).toBe(true);
  });

  test("try logs writes try.logs_read with the scenario that try scenario --start kept", async () => {
    await setupWithoutRuntime();
    await writeGatedState();
    await tenbox(["try", "scenario", "T-1", "2", "--start"], taskWorktree);

    await tenbox(["try", "logs", "T-1"], taskWorktree);

    const logs = project.tenport.storedEvents.filter((e) => e.type === "try.logs_read");
    expect(logs).toMatchObject([{ scenario: 2, lines: [] }]);
  });

  test("a command that runs past the time limit is stopped with a nonzero exit code and says so", async () => {
    await setupWithoutRuntime();
    const sha = await writeGatedState();
    const savedHome = process.env.TENBOX_HOME;
    process.env.TENBOX_HOME = project.tenboxHome;
    const target = { id: "T-1" as TaskId, sha, taskWorktree };

    const run = await tries.runCommand({ target, command: ["sleep", "30"], timeoutMs: 300 });

    if (savedHome === undefined) delete process.env.TENBOX_HOME;
    else process.env.TENBOX_HOME = savedHome;
    expect(run.exitCode).not.toBe(0);
    expect(run.output).toContain("hit the time limit of 300 ms");
  });

  test("try run without a command is a usage error and records nothing", async () => {
    await setupWithoutRuntime();
    await writeGatedState();

    const codes = await failureCodes([["try", "run", "T-1"]], taskWorktree);

    expect(codes).toEqual([[2, "usage"]]);
    const types = project.tenport.storedEvents.map((event) => event.type);
    expect(types).not.toContain("try.command_run");
  });
});
