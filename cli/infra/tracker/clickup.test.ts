import { afterEach, describe, expect, test } from "bun:test";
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
    const picked = pickStatus({
      statuses,
      status: "in_progress",
      name: "in review",
      listId: LIST_ID,
    });
    expect(picked).toBe("In Review");
  });
  test("a name the list lacks lists the statuses of the list and shows the setting", () => {
    const pick = () => pickStatus({ statuses, status: "done", name: "doing", listId: LIST_ID });
    expect(pick).toThrow(
      'ClickUp: no status "doing" in list 901; it has: Open, In Progress, In Review, Complete; set tracker.statuses, for example { done: "<status name>" }',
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

describe("clickup updateStatus", () => {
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
    const tracker = clickupTracker({
      kind: "clickup",
      api_key: "k",
      statuses: { in_progress: "in progress" },
    });
    const name = await tracker.updateStatus("abc", "in_progress");
    expect(name).toBe("In Progress");
  });
  test("a status the project does not name is skipped with no request", async () => {
    let calls = 0;
    globalThis.fetch = Object.assign(
      async () => {
        calls += 1;
        return Response.json({});
      },
      { preconnect: saved.preconnect },
    );
    const tracker = clickupTracker({ kind: "clickup", api_key: "k" });
    const name = await tracker.updateStatus("abc", "in_progress");
    expect(name).toBe("skipped");
    expect(calls).toBe(0);
  });
});

describe("clickup comments", () => {
  const saved = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = saved;
  });
  test("reads the comment endpoint, oldest first, ISO dates", async () => {
    const urls: string[] = [];
    globalThis.fetch = Object.assign(
      async (url: string | URL | Request) => {
        urls.push(String(url));
        return Response.json({
          comments: [
            { comment_text: "newer", user: { username: "bob" }, date: "1767312000000" },
            { comment_text: "older", user: { username: "ann" }, date: "1767225600000" },
          ],
        });
      },
      { preconnect: saved.preconnect },
    );
    const tracker = clickupTracker({ kind: "clickup", api_key: "k" });
    const found = await tracker.comments("abc");
    expect(urls).toEqual(["https://api.clickup.com/api/v2/task/abc/comment"]);
    expect(found).toEqual([
      { author: "ann", date: "2026-01-01T00:00:00.000Z", body: "older" },
      { author: "bob", date: "2026-01-02T00:00:00.000Z", body: "newer" },
    ]);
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

  test("findOpen reads the open tasks of the list and matches the whole name, ignoring case", async () => {
    const { calls } = answerEach([
      {
        tasks: [
          { id: "a1", name: "Add Login", url: "https://app.clickup.com/t/a1" },
          { id: "a2", name: "Add login page", url: "https://app.clickup.com/t/a2" },
        ],
      },
    ]);
    const tracker = clickupTracker({ kind: "clickup", api_key: "k", list: "901" });
    const found = await tracker.findOpen("add login");
    expect(found).toEqual({ id: "a1", url: "https://app.clickup.com/t/a1" });
    expect(calls[0]?.url).toBe("https://api.clickup.com/api/v2/list/901/task");
  });

  test("create posts the task to the list with its tags and returns its id and url", async () => {
    const { calls } = answerEach([{ id: "a3", url: "https://app.clickup.com/t/a3" }]);
    const tracker = clickupTracker({ kind: "clickup", api_key: "k", list: "901" });
    const made = await tracker.create({ title: "T", body: "**Why**\nx", labels: ["agent"] });
    expect(made).toEqual({ id: "a3", url: "https://app.clickup.com/t/a3" });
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
    await expect(tracker.create({ title: "T", body: "b", labels: [] })).rejects.toThrow(
      "ClickUp: set tracker.list to the id of the list, for example 901234567",
    );
  });

  test("--list writes to that list instead of tracker.list", async () => {
    const { calls } = answerEach([
      { tasks: [] },
      { id: "a4", url: "https://app.clickup.com/t/a4" },
    ]);
    const tracker = makeTracker({ kind: "clickup", api_key: "k", list: "901" }, { list: "777" });
    const found = await tracker.findOpen("T");
    await tracker.create({ title: "T", body: "b", labels: [] });
    expect(found).toBeNull();
    expect(calls.map((call) => call.url)).toEqual([
      "https://api.clickup.com/api/v2/list/777/task",
      "https://api.clickup.com/api/v2/list/777/task",
    ]);
  });

  test("--parent writes a subtask in the list of the parent and looks among its subtasks", async () => {
    const parent = {
      id: "p1",
      name: "Parent",
      markdown_description: null,
      url: "https://app.clickup.com/t/p1",
      status: { status: "open" },
      list: { id: "555" },
    };
    const { calls } = answerEach([
      parent,
      { tasks: [] },
      parent,
      { id: "a5", url: "https://app.clickup.com/t/a5" },
    ]);
    const tracker = makeTracker({ kind: "clickup", api_key: "k", list: "901" }, { parent: "p1" });
    await tracker.findOpen("T");
    const made = await tracker.create({ title: "T", body: "b", labels: [] });
    expect(made).toEqual({ id: "a5", url: "https://app.clickup.com/t/a5" });
    expect(calls.map((call) => call.url)).toEqual([
      "https://api.clickup.com/api/v2/task/p1?include_markdown_description=true",
      "https://api.clickup.com/api/v2/list/555/task?subtasks=true",
      "https://api.clickup.com/api/v2/task/p1?include_markdown_description=true",
      "https://api.clickup.com/api/v2/list/555/task",
    ]);
    expect(calls[3]?.body).toEqual({
      name: "T",
      markdown_description: "b",
      tags: [],
      parent: "p1",
    });
  });
});
