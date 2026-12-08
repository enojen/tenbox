import { afterEach, expect, spyOn, test } from "bun:test";
import path from "node:path";
import {
  noteAdded,
  outboxDir,
  type TenportEventBody,
  taskClosed,
  taskStarted,
} from "../../domain/events.ts";
import { projectId, taskId } from "../../domain/ids.ts";
import { projectHome } from "../../domain/projects.ts";
import { taskDir } from "../../domain/taskDirs.ts";
import { jsons, objects } from "../../domain/utils.ts";
import { files } from "../infra/files.ts";
import { exists, readEventLog } from "../test/helpers.ts";
import { makeTempProject, type TempProject } from "../test/tempProject.ts";
import { type FakeTenport, startFakeTenport, TENPORT_TOKEN } from "../test/tenport.ts";
import { events } from "./events.ts";

const HTTP_BAD_REQUEST = 400;
const HTTP_CONFLICT = 409;
const HTTP_SERVER_ERROR = 500;
const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const OLD_ID = "019a0000-0000-7000-8000-000000000001";
const OLD_AT = "2026-11-17T10:00:00.000Z";

const project = projectId("k7f3qa");
const where = { branch: "feat/TEN-1", base: "main" };
const started = taskStarted({ project, task: taskId("TEN-1"), ...where });
const closed = taskClosed({ project, task: taskId("TEN-1") });
const other = taskStarted({ project, task: taskId("TEN-2"), ...where });

let temp: TempProject;
let tenport: FakeTenport;

async function setup(): Promise<void> {
  temp = await makeTempProject({ "tenbox.yaml": "project: demo\n" });
  tenport = startFakeTenport();
}

const outbox = (): string => outboxDir(projectHome(temp.tenboxHome, project));

const save = async (body: TenportEventBody): Promise<void> => {
  await events.save({ taskDir: taskDir(temp.tenboxHome, project, body.task), body });
};

async function loggedTypes(task: string): Promise<unknown[]> {
  const logged = await readEventLog(taskDir(temp.tenboxHome, project, taskId(task)));
  return logged.map((event) => event?.type);
}

async function outboxEvents(): Promise<Record<string, unknown>[]> {
  const names = await files.list(outbox());
  const texts = await Promise.all(
    names.sort().map((name) => files.read(path.join(outbox(), name))),
  );
  return texts.map((text) => jsons.parse(text ?? "")).filter(objects.isRecord);
}

async function outboxTypes(): Promise<unknown[]> {
  const waiting = await outboxEvents();
  return waiting.map((event) => `${event.type} ${event.task}`);
}

async function putInOutbox(name: string, text: string): Promise<void> {
  await files.write(path.join(outbox(), name), text);
}

function stderrLines(): string[] {
  const lines: string[] = [];
  spyOn(process.stderr, "write").mockImplementation((chunk: string | Uint8Array) => {
    lines.push(String(chunk));
    return true;
  });
  return lines;
}

afterEach(async () => {
  tenport.stop();
  await temp.remove();
});

test("without TENPORT_URL and TENPORT_TOKEN the event goes only to the event log", async () => {
  await setup();
  await save(started);
  const kept = await exists(outbox());
  const logged = await loggedTypes("TEN-1");
  expect(tenport.requests()).toEqual([]);
  expect(kept).toBe(false);
  expect(logged).toEqual(["task.started"]);
});

test("with Tenport the event goes to the event log and the outbox, and the outbox empties", async () => {
  await setup();
  tenport.use();
  let inOutbox: unknown[] = [];
  let inLog: unknown[] = [];
  tenport.beforeAnswer(async () => {
    inOutbox = await outboxTypes();
    inLog = await loggedTypes("TEN-1");
  });
  await save(started);
  const waiting = await outboxTypes();
  const logged = await loggedTypes("TEN-1");
  expect([inOutbox, inLog]).toEqual([["task.started TEN-1"], ["task.started"]]);
  expect(waiting).toEqual([]);
  expect(logged).toEqual(["task.started"]);
});

test("a 400 answer drops the outbox file but keeps the event log file", async () => {
  await setup();
  tenport.use();
  tenport.answerNext(HTTP_BAD_REQUEST);
  stderrLines();
  await save(started);
  const waiting = await outboxTypes();
  const logged = await loggedTypes("TEN-1");
  expect(waiting).toEqual([]);
  expect(logged).toEqual(["task.started"]);
});

test("an event goes to POST /events with the token, a v7 id and the time", async () => {
  await setup();
  tenport.use();
  await save(started);
  const [post] = tenport.requests();
  const waiting = await outboxTypes();
  expect(post?.path).toBe("/events");
  expect(post?.authorization).toBe(`Bearer ${TENPORT_TOKEN}`);
  expect(post?.body).toEqual([
    { ...started, id: expect.stringMatching(UUID_V7), at: expect.any(String) },
  ]);
  expect(waiting).toEqual([]);
});

test("an event Tenport does not take waits in the outbox and goes first next time", async () => {
  await setup();
  tenport.use();
  tenport.answerNext(HTTP_SERVER_ERROR);
  await save(started);
  const waiting = await outboxTypes();
  await save(closed);
  const left = await outboxTypes();
  expect(waiting).toEqual(["task.started TEN-1"]);
  expect(tenport.events().map((event) => event.type)).toEqual([
    "task.started",
    "task.started",
    "task.closed",
  ]);
  expect(left).toEqual([]);
});

test("when the first waiting event fails, the later ones stay behind it in order", async () => {
  await setup();
  tenport.use();
  tenport.answerNext(HTTP_SERVER_ERROR);
  await save(started);
  tenport.answerNext(HTTP_SERVER_ERROR);
  await save(closed);
  const waiting = await outboxTypes();
  expect(waiting).toEqual(["task.started TEN-1", "task.closed TEN-1"]);
});

test("two sends at the same time both keep their event when Tenport fails", async () => {
  await setup();
  tenport.use();
  for (const _ of [1, 2, 3, 4]) tenport.answerNext(HTTP_SERVER_ERROR);
  await Promise.all([save(started), save(other)]);
  const waiting = await outboxTypes();
  expect(waiting.toSorted()).toEqual(["task.started TEN-1", "task.started TEN-2"]);
});

test("an event Tenport cannot reach waits in the outbox", async () => {
  await setup();
  tenport.use();
  tenport.stop();
  await save(started);
  const waiting = await outboxTypes();
  expect(waiting).toEqual(["task.started TEN-1"]);
});

test("a 409 answer means Tenport knows it already: the event is not kept", async () => {
  await setup();
  tenport.use();
  tenport.answerNext(HTTP_CONFLICT, { code: "event-conflict", detail: "the event is known" });
  await save(started);
  const waiting = await outboxTypes();
  expect(waiting).toEqual([]);
});

test("a 409 event-refused answer drops the event with a stderr line that gives the detail", async () => {
  await setup();
  tenport.use();
  tenport.answerNext(HTTP_CONFLICT, { code: "event-refused", detail: "the task is closed" });
  const lines = stderrLines();
  await save(started);
  const waiting = await outboxTypes();
  expect(waiting).toEqual([]);
  expect(lines.join("")).toContain("task event dropped: ");
  expect(lines.join("")).toContain("the task is closed");
});

test("a 400 answer drops the event with a stderr line, and the later events still go", async () => {
  await setup();
  tenport.use();
  tenport.answerNext(HTTP_SERVER_ERROR);
  await save(started);
  tenport.answerNext(HTTP_BAD_REQUEST);
  const lines = stderrLines();
  await save(other);
  const waiting = await outboxTypes();
  expect(tenport.events().map((event) => event.task)).toEqual(["TEN-1", "TEN-1", "TEN-2"]);
  expect(waiting).toEqual([]);
  expect(lines.join("")).toContain("task event dropped: ");
});

test("an event of a type this tenbox does not know is sent as it is", async () => {
  await setup();
  tenport.use();
  const paused = { id: OLD_ID, at: OLD_AT, type: "task.paused", project, task: "TEN-9" };
  await putInOutbox(`${OLD_ID}.json`, JSON.stringify(paused));
  await save(started);
  const waiting = await outboxTypes();
  expect(tenport.events().map((event) => event.type)).toEqual(["task.paused", "task.started"]);
  expect(waiting).toEqual([]);
});

test("an outbox file that is not JSON is dropped with a stderr line", async () => {
  await setup();
  tenport.use();
  await putInOutbox(`${OLD_ID}.json`, "{not json");
  const lines = stderrLines();
  await save(started);
  const waiting = await files.list(outbox());
  expect(tenport.events().map((event) => event.type)).toEqual(["task.started"]);
  expect(waiting).toEqual([]);
  expect(lines.join("")).toContain("task event dropped: ");
});

const listTen1 = (task = { project, task: taskId("TEN-1") }) =>
  events.list({ taskDir: taskDir(temp.tenboxHome, project, taskId("TEN-1")), task });

const storedNote = (n: number) => ({
  id: `019a0000-0000-7000-8000-${String(n).padStart(12, "0")}`,
  at: `2026-12-05T09:${String(Math.floor(n / 60)).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}.000Z`,
  type: "note.added",
  project,
  task: "TEN-1",
  text: `note ${n}`,
});

test("the events of a task without Tenport are the event log alone, oldest first", async () => {
  await setup();
  await save(started);
  await save(noteAdded({ project, task: taskId("TEN-1"), text: "n" }));
  await files.write(
    path.join(taskDir(temp.tenboxHome, project, taskId("TEN-1")), "events", "x.json.1.tmp"),
    "{",
  );
  const listed = await listTen1();
  expect(listed.map((event) => event.type)).toEqual(["task.started", "note.added"]);
  expect(tenport.requests()).toEqual([]);
});

test("the events of a task join the event log with Tenport's, one event per id", async () => {
  await setup();
  tenport.use();
  await save(started);
  const [sent] = tenport.events();
  const prOpened = {
    id: "019a0000-0000-7000-8000-0000000000ff",
    at: "2099-01-01T00:00:00.000Z",
    type: "pr.opened",
    project,
    task: "TEN-1",
    number: 7,
  };
  tenport.storedEvents.push(sent ?? {}, prOpened);
  const listed = await listTen1();
  const read = tenport.requests().filter((request) => request.method === "GET");
  expect(read.map((request) => request.path)).toEqual(["/tasks/TEN-1/events"]);
  expect(listed.map((event) => event.id)).toEqual([String(sent?.id), prOpened.id]);
  expect(listed[1]).toEqual(prOpened);
});

test("the events of Tenport are read page by page", async () => {
  await setup();
  tenport.use();
  for (let n = 1; n <= 101; n += 1) tenport.storedEvents.push(storedNote(n));
  const listed = await listTen1();
  const read = tenport.requests().filter((request) => request.method === "GET");
  expect(read.length).toBe(2);
  expect(listed.length).toBe(101);
  expect(listed.at(-1)).toMatchObject({ text: "note 101" });
});

test("when Tenport does not answer, the events are the event log alone", async () => {
  await setup();
  await save(started);
  tenport.use();
  tenport.answerNext(HTTP_SERVER_ERROR);
  const lines = stderrLines();
  const listed = await listTen1();
  expect(listed.map((event) => event.type)).toEqual(["task.started"]);
  expect(lines.join("")).toContain("events of Tenport not read, the event log alone is used");
});

test("without a project id Tenport is not asked", async () => {
  await setup();
  tenport.use();
  await save(started);
  const listed = await events.list({
    taskDir: taskDir(temp.tenboxHome, project, taskId("TEN-1")),
    task: null,
  });
  expect(listed.map((event) => event.type)).toEqual(["task.started"]);
  expect(tenport.requests().filter((request) => request.method === "GET")).toEqual([]);
});
