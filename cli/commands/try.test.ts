import { Database } from "bun:sqlite";
import { afterEach, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { files } from "../infra/files.ts";
import { git } from "../infra/git.ts";
import { type FakeClaude, failureCodes, makeFakeClaude, tenbox } from "../test/cli.ts";
import { fakeDocker } from "../test/fakeTools.ts";
import { readEventLog, writeTaskEvent } from "../test/helpers.ts";
import { makeTempProject, type TempProject } from "../test/tempProject.ts";

let project: TempProject;
let taskWorktree: string;

const MANIFEST = 'project: demo\nchecks:\n  fast:\n    unit: "true"\n  full:\n    e2e: "true"\n';
const COMPOSE = 'services:\n  api:\n    build: .\n    ports:\n      - "8080:3000"\n';

async function setup(): Promise<void> {
  project = await makeTempProject({
    "tenbox.yaml": MANIFEST,
    "compose.yaml": COMPOSE,
  });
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
    ["try", "list", "T-1", "--none", "--reason", "r"],
    ["try", "write", "--none", "--reason", "r"],
  ];
  const codes = await failureCodes(argsList, taskWorktree);
  expect(codes).toEqual(argsList.map(() => [2, "usage"]));
  const logged = await readEventLog(path.join(taskWorktree, ".tenbox"));
  expect(logged.map((event) => event?.type)).toEqual(["task.started"]);
});

const eventTypes = async () => {
  const logged = await readEventLog(path.join(taskWorktree, ".tenbox"));
  return logged.map((event) => event?.type);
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
  const logged = await readEventLog(path.join(taskWorktree, ".tenbox"));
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
  await writeTaskEvent(taskWorktree, {
    id: WRITTEN_ID,
    type: "try.written",
    scenarios: ["s1", "s2"],
  });
  await writeTaskEvent(taskWorktree, { id: GATE_ID, type: "gate.passed", sha });
  const full = { id: FULL_ID, type: "check.finished", tier: "full", sha, ok: true, summary: "g" };
  await writeTaskEvent(taskWorktree, full);
  return sha;
}

async function reportScenarios(sha: string, round: string): Promise<void> {
  for (const [index, text] of ["s1", "s2"].entries()) {
    await writeTaskEvent(taskWorktree, {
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
  const outside = await emptyDir();
  try {
    const run = await tenbox(["try", "show", "T-1"], outside);
    expect(run.json).toEqual({
      ok: true,
      task: "T-1",
      scenarios: ["s1", "s2"],
      address: "http://localhost:8080",
      database: null,
      guide: null,
    });
  } finally {
    await files.remove(outside);
  }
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
  const calls = fakeDocker();
  const claude = await makeFakeClaude(project.root);

  const run = await tenbox(["try", "done", "T-1"], taskWorktree, claude.env);

  expect(run.json).toMatchObject({ ok: true, step: "pr-worker", agent: { state: "started" } });
  const logged = await readEventLog(path.join(taskWorktree, ".tenbox"));
  expect(logged.filter((event) => event?.type === "try.finished")).toMatchObject([
    { sha, ok: true, errors: [] },
  ]);
  expect(calls).toEqual([["compose", "-p", "tenbox-demo-t-1", "down", "-v"]]);
  const starts = await backgroundStarts(claude);
  expect(starts).toHaveLength(1);
});

test("try done with --error writes try.finished red with every error", async () => {
  await setup();
  const sha = await writeTryState();
  fakeDocker();
  const claude = await makeFakeClaude(project.root);

  const run = await tenbox(
    ["try", "done", "T-1", "--error", "POST /items gives 500", "--error", "GET /items is empty"],
    taskWorktree,
    claude.env,
  );

  expect(run.json).toMatchObject({ ok: true, step: "worker", agent: { state: "started" } });
  const logged = await readEventLog(path.join(taskWorktree, ".tenbox"));
  expect(logged.filter((event) => event?.type === "try.finished")).toMatchObject([
    { sha, ok: false, errors: ["POST /items gives 500", "GET /items is empty"] },
  ]);
});

test("try done twice writes one try.finished for the sha", async () => {
  await setup();
  await writeTryState();
  fakeDocker();
  const claude = await makeFakeClaude(project.root);

  await tenbox(["try", "done", "T-1", "--error", "e"], taskWorktree, claude.env);
  await tenbox(["try", "done", "T-1"], taskWorktree, claude.env);

  const types = await eventTypes();
  expect(types.filter((type) => type === "try.finished")).toHaveLength(1);
});

test("next on the step try starts the project from the compose.yaml with the image, then the try agent", async () => {
  await setup();
  const sha = await writeTryState();
  const calls = fakeDocker();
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
    services: { api: { image: `demo:${sha}`, ports: ["8080:3000"] } },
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
  const calls = fakeDocker();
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
  const calls = fakeDocker();
  const claude = await makeFakeClaude(project.root);

  const run = await tenbox(["next", "T-1"], taskWorktree, claude.env);

  expect(run.exitCode).toBe(0);
  expect(run.json).toMatchObject({ ok: true, step: "worker", agent: { state: "started" } });
  const logged = await readEventLog(path.join(taskWorktree, ".tenbox"));
  const failed = logged.filter((event) => event?.type === "runtime.failed");
  expect(failed).toMatchObject([
    { sha, reason: expect.stringContaining("compose.yaml is not supported") },
  ]);
  expect(logged.some((event) => event?.type === "try.finished")).toBe(false);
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
  const logged = await readEventLog(path.join(taskWorktree, ".tenbox"));
  expect(logged.filter((event) => event?.type === "runtime.failed")).toMatchObject([
    { sha, reason: expect.stringContaining("Cannot connect to the Docker daemon") },
  ]);
});

test("next on the step try twice after a runtime.failed starts a worker again and writes no second one", async () => {
  await setupWithBadCompose();
  fakeDocker();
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
  fakeDocker();
  const claude = await makeFakeClaude(project.root);

  await tenbox(["next", "T-1"], taskWorktree, claude.env);
  await tenbox(["next", "T-1"], taskWorktree, claude.env);

  const tryDirs = await files.list(path.join(project.tenboxHome, "try"));
  expect(tryDirs).toHaveLength(1);
});

test("try done keeps the try directory, also when it runs twice", async () => {
  await setup();
  await writeTryState();
  fakeDocker();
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
  fakeDocker();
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
  fakeDocker();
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
  fakeDocker();
  const claude = await makeFakeClaude(project.root);

  await tenbox(["try", "done", "T-1", "--error", "e1"], taskWorktree, claude.env);
  await writeTaskEvent(taskWorktree, {
    id: "019a0000-0000-7000-8000-0000000gate2",
    type: "gate.passed",
    sha,
  });
  await reportScenarios(sha, "2");
  await tenbox(["try", "done", "T-1", "--error", "e2"], taskWorktree, claude.env);

  const logged = await readEventLog(path.join(taskWorktree, ".tenbox"));
  expect(logged.filter((event) => event?.type === "try.finished")).toMatchObject([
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

function writeDatabase(dir: string): void {
  mkdirSync(dir, { recursive: true });
  const db = new Database(path.join(dir, "app.db"));
  db.run("pragma journal_mode = wal");
  db.run("create table items (id integer primary key, name text)");
  db.run("insert into items (name) values ('first'), ('second')");
}

function copyingDocker(): string[][] {
  return fakeDocker((args) => {
    if (args[3] === "cp") writeDatabase(path.join(args[5] ?? "", "data"));
    return {};
  });
}

test("try show prints the database of the manifest, and null without one", async () => {
  await setupWithDatabase();
  await writeTryState();
  const run = await tenbox(["try", "show", "T-1"], taskWorktree);
  expect(run.json).toMatchObject({ database: { service: "api", path: "/data/app.db" } });
});

test("try show prints database null when the manifest has no try database", async () => {
  await setup();
  await writeTryState();
  const run = await tenbox(["try", "show", "T-1"], taskWorktree);
  expect(run.json).toMatchObject({ database: null });
});

test("try db copies the folder of the database out of the service and prints the rows of the query", async () => {
  await setupWithDatabase();
  await writeTryState();
  const calls = copyingDocker();
  const outside = await emptyDir();
  try {
    const sql = "select name from items order by id";
    const run = await tenbox(["try", "db", "T-1", "--sql", sql], outside);
    expect(run.json).toEqual({
      ok: true,
      task: "T-1",
      rows: [{ name: "first" }, { name: "second" }],
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.slice(0, 5)).toEqual(["compose", "-p", "tenbox-demo-t-1", "cp", "api:/data"]);
  } finally {
    await files.remove(outside);
  }
});

test("try db does not change the database of the running project", async () => {
  await setupWithDatabase();
  await writeTryState();
  copyingDocker();
  const run = await tenbox(["try", "db", "T-1", "--sql", "delete from items"], taskWorktree);
  expect(run.exitCode).toBe(1);
  expect(run.json).toMatchObject({ ok: false, code: "try-db" });
});

test("try db with a query that fails is try-db, with the reason of SQLite", async () => {
  await setupWithDatabase();
  await writeTryState();
  copyingDocker();
  const run = await tenbox(
    ["try", "db", "T-1", "--sql", "select * from missing_items"],
    taskWorktree,
  );
  expect(run.exitCode).toBe(1);
  expect(run.json).toMatchObject({ ok: false, code: "try-db" });
  expect(run.json.error).toContain("no such table: missing_items");
});

test("try db without a try database in the manifest is no-try-database", async () => {
  await setup();
  await writeTryState();
  const calls = fakeDocker();
  const run = await tenbox(["try", "db", "T-1", "--sql", "select 1"], taskWorktree);
  expect(run.exitCode).toBe(1);
  expect(run.json).toMatchObject({ ok: false, code: "no-try-database" });
  expect(calls).toEqual([]);
});

test("try db without --sql is a usage error", async () => {
  await setupWithDatabase();
  await writeTryState();
  const codes = await failureCodes([["try", "db", "T-1"]], taskWorktree);
  expect(codes).toEqual([[2, "usage"]]);
});

test("try logs prints the log lines of the project, and only the newer ones with --since", async () => {
  await setup();
  await writeTryState();
  const calls = fakeDocker(() => ({ stdout: '{"level":"INFO"}\n{"level":"WARN"}\n' }));
  const run = await tenbox(["try", "logs", "T-1"], taskWorktree);
  expect(run.json).toEqual({
    ok: true,
    task: "T-1",
    lines: ['{"level":"INFO"}', '{"level":"WARN"}'],
  });
  await tenbox(["try", "logs", "T-1", "--since", "2m"], taskWorktree);
  expect(calls).toEqual([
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
  await Bun.write(path.join(taskWorktree, "docs", "try.md"), "# Changed after the gate\n");
  const run = await tenbox(["try", "show", "T-1"], taskWorktree);
  expect(run.json).toMatchObject({ ok: true, guide: GUIDE });
});

interface SeenRequest {
  method: string;
  path: string;
  body: string;
  header: string | null;
}

async function setupWithServer(
  answer: (request: Request) => Response,
): Promise<{ seen: SeenRequest[]; stop: () => void }> {
  const seen: SeenRequest[] = [];
  const server = Bun.serve({
    port: 0,
    fetch: async (request) => {
      const url = new URL(request.url);
      const body = await request.text();
      seen.push({
        method: request.method,
        path: url.pathname,
        body,
        header: request.headers.get("x-try"),
      });
      return answer(request);
    },
  });
  project = await makeTempProject({
    "tenbox.yaml": MANIFEST,
    "compose.yaml": `services:\n  api:\n    build: .\n    ports:\n      - "${server.port}:3000"\n`,
  });
  await tenbox(["start", "T-1", "--no-claude", "--no-setup"], project.mainDir);
  taskWorktree = path.join(project.wtRoot, "demo", "T-1");
  return { seen, stop: () => server.stop(true) };
}

async function lastLogged() {
  const logged = await readEventLog(path.join(taskWorktree, ".tenbox"));
  return logged.at(-1);
}

test("try call sends the request to the address, prints the status and the answer, and records try.call_made", async () => {
  const server = await setupWithServer(() => Response.json({ items: [1] }, { status: 201 }));
  try {
    const sha = await writeTryState();
    const outside = await emptyDir();
    const run = await tenbox(
      ["try", "call", "T-1", "POST", "/items", "--body", '{"name":"a"}', "--header", "x-try: yes"],
      outside,
    );
    await files.remove(outside);

    expect(run.json).toEqual({ ok: true, task: "T-1", status: 201, answer: { items: [1] } });
    expect(server.seen).toEqual([
      { method: "POST", path: "/items", body: '{"name":"a"}', header: "yes" },
    ]);
    const logged = await lastLogged();
    expect(logged).toMatchObject({
      type: "try.call_made",
      sha,
      method: "POST",
      path: "/items",
      body: '{"name":"a"}',
      status: 201,
      answer: { items: [1] },
    });
    expect(logged).not.toHaveProperty("truncated");
  } finally {
    server.stop();
  }
});

test("try call prints an answer that is not JSON as text, and an error status is still ok", async () => {
  const server = await setupWithServer(() => new Response("not found", { status: 404 }));
  try {
    await writeTryState();
    const run = await tenbox(["try", "call", "T-1", "GET", "/missing"], taskWorktree);
    expect(run.exitCode).toBe(0);
    expect(run.json).toEqual({ ok: true, task: "T-1", status: 404, answer: "not found" });
    const logged = await lastLogged();
    expect(logged).toMatchObject({ body: null, status: 404, answer: "not found" });
  } finally {
    server.stop();
  }
});

test("try call prints a large answer whole and records it cut to 64 KiB with truncated", async () => {
  const large = "a".repeat(70 * 1024);
  const server = await setupWithServer(() => new Response(large));
  try {
    await writeTryState();
    const run = await tenbox(["try", "call", "T-1", "GET", "/large"], taskWorktree);
    expect(run.json.answer).toBe(large);
    const logged = await lastLogged();
    expect(logged).toMatchObject({ type: "try.call_made", truncated: true });
    expect(logged).toHaveProperty("answer", "a".repeat(64 * 1024));
  } finally {
    server.stop();
  }
});

test("try call takes an upper case METHOD and a PATH that starts with /", async () => {
  await setup();
  await writeTryState();
  const argsList = [
    ["try", "call", "T-1", "get", "/items"],
    ["try", "call", "T-1", "GET", "http://example.com/items"],
    ["try", "call", "T-1", "GET"],
    ["try", "call", "T-1", "GET", "/items", "--header", "no colon"],
  ];
  const codes = await failureCodes(argsList, taskWorktree);
  expect(codes).toEqual(argsList.map(() => [2, "usage"]));
});

test("try call to a project that does not answer is try-call and records nothing", async () => {
  const server = await setupWithServer(() => new Response("never"));
  server.stop();
  await writeTryState();
  const run = await tenbox(["try", "call", "T-1", "GET", "/items"], taskWorktree);
  expect(run.exitCode).toBe(1);
  expect(run.json).toMatchObject({ ok: false, code: "try-call" });
  const types = await eventTypes();
  expect(types).not.toContain("try.call_made");
});

test("try db records try.db_queried with the query and its rows", async () => {
  await setupWithDatabase();
  const sha = await writeTryState();
  copyingDocker();
  const sql = "select name from items order by id";
  await tenbox(["try", "db", "T-1", "--sql", sql], taskWorktree);
  const logged = await lastLogged();
  expect(logged).toMatchObject({
    type: "try.db_queried",
    sha,
    sql,
    rows: [{ name: "first" }, { name: "second" }],
  });
  expect(logged).not.toHaveProperty("truncated");
});

test("try db prints every row and records the first 50 with truncated", async () => {
  await setupWithDatabase();
  await writeTryState();
  copyingDocker();
  const sql =
    "with recursive n(x) as (select 1 union all select x + 1 from n where x < 60) select x from n";
  const run = await tenbox(["try", "db", "T-1", "--sql", sql], taskWorktree);
  expect(run.json.rows).toHaveLength(60);
  const logged = await lastLogged();
  expect(logged).toMatchObject({ type: "try.db_queried", truncated: true });
  expect(logged).toHaveProperty("rows.length", 50);
});

test("try logs records try.logs_read with its since and its lines", async () => {
  await setup();
  const sha = await writeTryState();
  fakeDocker(() => ({ stdout: '{"level":"INFO"}\n' }));
  await tenbox(["try", "logs", "T-1"], taskWorktree);
  const first = await lastLogged();
  expect(first).toMatchObject({
    type: "try.logs_read",
    sha,
    since: null,
    lines: ['{"level":"INFO"}'],
  });
  await tenbox(["try", "logs", "T-1", "--since", "2m"], taskWorktree);
  const second = await lastLogged();
  expect(second).toMatchObject({ type: "try.logs_read", since: "2m" });
});

test("try scenario records try.scenario_finished with the text of the scenario and its errors", async () => {
  await setup();
  const sha = await writeGatedState();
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
  const calls = fakeDocker();
  await tenbox(["try", "scenario", "T-1", "1"], taskWorktree);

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
  fakeDocker();
  const claude = await makeFakeClaude(project.root);
  await tenbox(["try", "scenario", "T-1", "1", "--error", "first look"], taskWorktree);
  await tenbox(["try", "scenario", "T-1", "1"], taskWorktree);
  await tenbox(["try", "scenario", "T-1", "2", "--error", "POST /items gives 500"], taskWorktree);

  await tenbox(
    ["try", "done", "T-1", "--error", "the server wrote an ERROR"],
    taskWorktree,
    claude.env,
  );

  const logged = await readEventLog(path.join(taskWorktree, ".tenbox"));
  expect(logged.filter((event) => event?.type === "try.finished")).toMatchObject([
    {
      sha,
      ok: false,
      errors: ["scenario 2 (s2): POST /items gives 500", "the server wrote an ERROR"],
    },
  ]);
});
