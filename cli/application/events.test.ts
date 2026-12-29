import { afterEach, expect, test } from "bun:test";
import { taskClosed, taskStarted } from "../../domain/events.ts";
import { projectId, taskId } from "../../domain/ids.ts";
import { projectHome } from "../../domain/projects.ts";
import { files } from "../infra/files.ts";
import { makeTempProject, type TempProject } from "../test/tempProject.ts";
import { TENPORT_TOKEN } from "../test/tenport.ts";
import { events } from "./events.ts";

const HTTP_CONFLICT = 409;
const HTTP_SERVER_ERROR = 500;
const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const project = projectId("k7f3qa");
const ten1 = { project, task: taskId("TEN-1") };
const started = taskStarted({ ...ten1, branch: "feat/TEN-1", base: "main" });
const closed = taskClosed(ten1);

let temp: TempProject;

async function setup(): Promise<void> {
  temp = await makeTempProject({ "tenbox.yaml": "project: demo\n" });
}

afterEach(async () => {
  await temp.remove();
});

const storedNote = (n: number) => ({
  id: `019a0000-0000-7000-8000-${String(n).padStart(12, "0")}`,
  at: `2026-12-05T09:${String(Math.floor(n / 60)).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}.000Z`,
  type: "note.added",
  project,
  task: "TEN-1",
  text: `note ${n}`,
});

test("an event goes to POST /events with the token, a v7 id and the time", async () => {
  await setup();
  await events.save(started);
  const [post] = temp.tenport.requests();
  expect(post?.path).toBe("/events");
  expect(post?.authorization).toBe(`Bearer ${TENPORT_TOKEN}`);
  expect(post?.body).toEqual([
    { ...started, id: expect.stringMatching(UUID_V7), at: expect.any(String) },
  ]);
});

test("a saved event leaves no file in the Tenbox home", async () => {
  await setup();
  await events.save(started);
  const home = await files.list(projectHome(temp.tenboxHome, project));
  expect(home).toEqual([]);
});

test("without TENPORT_URL and TENPORT_TOKEN a save fails with no-tenport", async () => {
  await setup();
  delete process.env.TENPORT_URL;
  await expect(events.save(started)).rejects.toMatchObject({ code: "no-tenport" });
});

test("a save fails when Tenport answers with an error, and the next save still goes", async () => {
  await setup();
  temp.tenport.answerNext(HTTP_SERVER_ERROR);
  await expect(events.save(started)).rejects.toThrow();
  await events.save(started);
  await events.save(closed);
  expect(temp.tenport.events().map((event) => event.type)).toEqual([
    "task.started",
    "task.started",
    "task.closed",
  ]);
});

test("a save fails when Tenport answers 409", async () => {
  await setup();
  temp.tenport.answerNext(HTTP_CONFLICT, { code: "event-refused", detail: "the task is closed" });
  await expect(events.save(started)).rejects.toThrow();
});

test("a save fails when Tenport cannot be reached", async () => {
  await setup();
  temp.tenport.stop();
  await expect(events.save(started)).rejects.toThrow();
});

test("the events of a task are the events of Tenport, read page by page", async () => {
  await setup();
  for (let n = 1; n <= 101; n += 1) temp.tenport.storedEvents.push(storedNote(n));
  const listed = await events.list(ten1);
  const read = temp.tenport.requests().filter((request) => request.method === "GET");
  expect(read.map((request) => request.path)).toEqual([
    "/tasks/TEN-1/events",
    "/tasks/TEN-1/events",
  ]);
  expect(listed.length).toBe(101);
  expect(listed.at(-1)).toMatchObject({ text: "note 101" });
});

test("a saved event is in the events of its task", async () => {
  await setup();
  const saved = await events.save(started);
  const listed = await events.list(ten1);
  expect(listed).toEqual([saved]);
});

test("the events of a task fail when Tenport answers with an error", async () => {
  await setup();
  temp.tenport.answerNext(HTTP_SERVER_ERROR);
  await expect(events.list(ten1)).rejects.toThrow();
});

test("without TENPORT_URL and TENPORT_TOKEN the events of a task fail with no-tenport", async () => {
  await setup();
  delete process.env.TENPORT_TOKEN;
  await expect(events.list(ten1)).rejects.toMatchObject({ code: "no-tenport" });
});
