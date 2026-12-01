import { afterEach, describe, expect, test } from "bun:test";
import { taskId } from "../../../domain/ids.ts";
import { type ClickupStatus, clickupTracker, pickStatus } from "./clickup.ts";
import { makeTracker } from "./index.ts";

const LIST_ID = "901";
const statuses: ClickupStatus[] = [
  { status: "Complete", type: "closed", orderindex: 4 },
  { status: "In Progress", type: "custom", orderindex: 2 },
  { status: "In Review", type: "custom", orderindex: 3 },
  { status: "Open", type: "open", orderindex: 0 },
];

describe("pickStatus", () => {
  test("gives the status of the list with the name, ignoring case", () => {
    expect(pickStatus({ statuses, name: "in review", listId: LIST_ID })).toBe("In Review");
  });
  test("a name the list lacks is an error that lists the statuses of the list", () => {
    const pick = () => pickStatus({ statuses, name: "doing", listId: LIST_ID });
    expect(pick).toThrow(
      'ClickUp: no status "doing" in list 901; it has: Open, In Progress, In Review, Complete',
    );
  });
});

describe("clickupTracker", () => {
  const saved = process.env.CLICKUP_API_KEY;
  afterEach(() => {
    if (saved === undefined) delete process.env.CLICKUP_API_KEY;
    else process.env.CLICKUP_API_KEY = saved;
  });
  test("without a key it fails with the tracker-auth error", () => {
    delete process.env.CLICKUP_API_KEY;
    expect(() => clickupTracker({ kind: "clickup" })).toThrow(
      "ClickUp: set tracker.api_key in tenbox.local.yaml or CLICKUP_API_KEY",
    );
  });
});

describe("clickup updateTaskStatus", () => {
  const saved = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = saved;
  });
  test("returns the real status name it set", async () => {
    globalThis.fetch = Object.assign(
      async (url: string | URL | Request) => {
        const path = String(url);
        if (path.includes("/list/")) return Response.json({ statuses });
        return Response.json({
          id: "abc",
          name: "t",
          markdown_description: null,
          url: "u",
          status: { status: "Open" },
          list: { id: LIST_ID },
        });
      },
      { preconnect: saved.preconnect },
    );
    const tracker = clickupTracker({ kind: "clickup", api_key: "k" });
    const name = await tracker.updateTaskStatus(taskId("abc"), "in progress");
    expect(name).toBe("In Progress");
  });
});

describe("clickup getTask", () => {
  const saved = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = saved;
  });
  test("reads the task and its comments, comments oldest first with ISO dates", async () => {
    const urls: string[] = [];
    const task = {
      id: "abc",
      name: "Cancel",
      markdown_description: "d",
      url: "https://app.clickup.com/t/abc",
      status: { status: "Open" },
      list: { id: LIST_ID },
    };
    const comments = [
      { comment_text: "newer", user: { username: "bob" }, date: "1767312000000" },
      { comment_text: "older", user: { username: "ann" }, date: "1767225600000" },
    ];
    globalThis.fetch = Object.assign(
      async (url: string | URL | Request) => {
        urls.push(String(url));
        return Response.json(String(url).endsWith("/comment") ? { comments } : task);
      },
      { preconnect: saved.preconnect },
    );
    const tracker = clickupTracker({ kind: "clickup", api_key: "k" });
    const found = await tracker.getTask(taskId("abc"));
    expect(urls).toEqual([
      "https://api.clickup.com/api/v2/task/abc?include_markdown_description=true",
      "https://api.clickup.com/api/v2/task/abc/comment",
    ]);
    expect(found).toEqual({
      id: taskId("abc"),
      title: "Cancel",
      description: "d",
      url: "https://app.clickup.com/t/abc",
      tracker: "clickup",
      comments: [
        { author: "ann", date: "2026-01-01T00:00:00.000Z", body: "older" },
        { author: "bob", date: "2026-01-02T00:00:00.000Z", body: "newer" },
      ],
    });
  });
});

describe("clickup new tasks", () => {
  const saved = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = saved;
  });

  interface Call {
    url: string;
    method: string | undefined;
    body: unknown;
  }

  function answerEach(answers: unknown[]): { calls: Call[] } {
    const calls: Call[] = [];
    globalThis.fetch = Object.assign(
      async (url: unknown, init?: RequestInit) => {
        const body = init?.body === undefined ? undefined : JSON.parse(String(init.body));
        calls.push({ url: String(url), method: init?.method, body });
        return Response.json(answers[calls.length - 1]);
      },
      { preconnect: saved.preconnect },
    );
    return { calls };
  }

  test("create posts the task to the list with its tags and returns its id and url", async () => {
    const { calls } = answerEach([{ id: "a3", url: "https://app.clickup.com/t/a3" }]);
    const tracker = clickupTracker({ kind: "clickup", api_key: "k", list: "901" });
    const made = await tracker.createTask({ title: "T", body: "**Why**\nx", labels: ["agent"] });
    expect(made).toEqual({
      id: taskId("a3"),
      title: "T",
      description: "**Why**\nx",
      url: "https://app.clickup.com/t/a3",
      tracker: "clickup",
      comments: [],
    });
    expect(calls).toEqual([
      {
        url: "https://api.clickup.com/api/v2/list/901/task",
        method: "POST",
        body: { name: "T", markdown_description: "**Why**\nx", tags: ["agent"] },
      },
    ]);
  });

  test("without tracker.list, create refuses with tracker and names the setting", async () => {
    answerEach([]);
    const tracker = clickupTracker({ kind: "clickup", api_key: "k" });
    await expect(tracker.createTask({ title: "T", body: "b", labels: [] })).rejects.toThrow(
      "ClickUp: set tracker.list to the id of the list, for example 901234567",
    );
  });

  test("with tracker.parent a new task is a subtask in the list of the parent", async () => {
    const parent = {
      id: "p1",
      name: "Parent",
      markdown_description: null,
      url: "https://app.clickup.com/t/p1",
      status: { status: "open" },
      list: { id: "555" },
    };
    const { calls } = answerEach([parent, { id: "a5", url: "https://app.clickup.com/t/a5" }]);
    const tracker = makeTracker({ kind: "clickup", api_key: "k", list: "901", parent: "p1" });
    const made = await tracker.createTask({ title: "T", body: "b", labels: [] });
    expect(made).toMatchObject({ id: taskId("a5"), url: "https://app.clickup.com/t/a5" });
    expect(calls.map((call) => call.url)).toEqual([
      "https://api.clickup.com/api/v2/task/p1?include_markdown_description=true",
      "https://api.clickup.com/api/v2/list/555/task",
    ]);
    expect(calls[1]?.body).toEqual({
      name: "T",
      markdown_description: "b",
      tags: [],
      parent: "p1",
    });
  });
});
