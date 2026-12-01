import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { taskId } from "../../../domain/ids.ts";
import { processes } from "../processes.ts";
import { githubIssues, githubTracker } from "./github.ts";

type Run = typeof processes.run;

const ok = (stdout: string) => Promise.resolve({ code: 0, stdout, stderr: "", timedOut: false });

describe("github tracker", () => {
  const calls: string[][] = [];
  afterEach(() => {
    calls.length = 0;
  });

  function answer(reply: (args: string[]) => ReturnType<Run>): void {
    spyOn(processes, "run").mockImplementation((cmd) => {
      calls.push(cmd);
      return reply(cmd);
    });
  }

  const issue = {
    number: 23,
    title: "Add tenbox login",
    body: "**Why**\nx",
    url: "https://github.com/o/r/issues/23",
    state: "OPEN",
  };
  const comments = [
    { author: { login: "bob" }, body: "newer", createdAt: "2026-01-02T00:00:00Z" },
    { author: { login: "ann" }, body: "older", createdAt: "2026-01-01T00:00:00Z" },
  ];

  test("getTask reads the issue and its comments with gh issue view, comments oldest first", async () => {
    answer((args) => ok(JSON.stringify(args[5] === "comments" ? { comments } : issue)));
    const task = await githubTracker.getTask(taskId("23"));
    expect(task).toEqual({
      id: taskId("23"),
      title: "Add tenbox login",
      description: "**Why**\nx",
      url: "https://github.com/o/r/issues/23",
      tracker: "github",
      comments: [
        { author: "ann", date: "2026-01-01T00:00:00Z", body: "older" },
        { author: "bob", date: "2026-01-02T00:00:00Z", body: "newer" },
      ],
    });
    expect(calls).toEqual([
      ["gh", "issue", "view", "23", "--json", "number,title,body,url,state"],
      ["gh", "issue", "view", "23", "--json", "comments"],
    ]);
  });

  test("getTask fails with the gh message when the issue is not found", async () => {
    answer(() =>
      Promise.resolve({
        code: 1,
        stdout: "",
        stderr: "Could not resolve to an issue",
        timedOut: false,
      }),
    );
    await expect(githubTracker.getTask(taskId("999"))).rejects.toThrow(
      "gh issue view failed: Could not resolve to an issue",
    );
  });

  test("the status closed closes an open issue", async () => {
    answer((args) => (args[2] === "view" ? ok(JSON.stringify(issue)) : ok("")));
    const shown = await githubTracker.updateTaskStatus(taskId("23"), "closed");
    expect(shown).toBe("CLOSED");
    expect(calls.map((c) => c[2])).toEqual(["view", "close"]);
  });

  test("the status the issue has already changes nothing", async () => {
    answer(() => ok(JSON.stringify({ ...issue, state: "CLOSED" })));
    const shown = await githubTracker.updateTaskStatus(taskId("23"), "Closed");
    expect(shown).toBe("CLOSED");
    expect(calls.map((c) => c[2])).toEqual(["view"]);
  });

  test("the status open reopens a closed issue", async () => {
    answer((args) =>
      args[2] === "view" ? ok(JSON.stringify({ ...issue, state: "CLOSED" })) : ok(""),
    );
    const shown = await githubTracker.updateTaskStatus(taskId("23"), "open");
    expect(shown).toBe("OPEN");
    expect(calls.map((c) => c[2])).toEqual(["view", "reopen"]);
  });

  test("a status an issue does not have is a tracker error, before any gh call", async () => {
    answer(() => ok(JSON.stringify(issue)));
    await expect(githubTracker.updateTaskStatus(taskId("23"), "doing")).rejects.toThrow(
      'GitHub Issues: no status "doing"; an issue is open or closed',
    );
    expect(calls).toEqual([]);
  });

  test("an output that does not fit is a gh error", async () => {
    answer(() => ok('{"number":"x"}'));
    await expect(githubTracker.getTask(taskId("23"))).rejects.toThrow(
      "gh issue view failed: output does not fit",
    );
  });
});

describe("github tracker: new tasks", () => {
  const calls: string[][] = [];
  afterEach(() => {
    calls.length = 0;
  });

  /** One stdout per gh call, in order. */
  function answerEach(outputs: string[]): void {
    spyOn(processes, "run").mockImplementation((cmd) => {
      calls.push(cmd);
      return ok(outputs[calls.length - 1] ?? "");
    });
  }

  test("create makes the labels the repository lacks, then the issue, and returns its number", async () => {
    const labels = JSON.stringify([{ name: "feature" }]);
    answerEach(["true", labels, "", "https://github.com/o/r/issues/9"]);
    const task = { title: "T", body: "**Why**\nx", labels: ["feature", "agent"] };
    const made = await githubTracker.createTask(task);
    expect(made).toEqual({
      id: taskId("9"),
      title: "T",
      description: "**Why**\nx",
      url: "https://github.com/o/r/issues/9",
      tracker: "github",
      comments: [],
    });
    expect(calls).toEqual([
      ["gh", "api", "repos/{owner}/{repo}", "--jq", ".permissions.push"],
      ["gh", "label", "list", "--limit", "100", "--json", "name"],
      ["gh", "label", "create", "agent"],
      [
        "gh",
        "issue",
        "create",
        "--title",
        "T",
        "--body",
        "**Why**\nx",
        "--label",
        "feature",
        "--label",
        "agent",
      ],
    ]);
  });

  test("without push access, create sets no label and names them on the first line of the body", async () => {
    answerEach(["false", "https://github.com/o/r/issues/9"]);
    const task = { title: "T", body: "**Why**\nx", labels: ["bug", "agent"] };
    await githubTracker.createTask(task);
    expect(calls).toEqual([
      ["gh", "api", "repos/{owner}/{repo}", "--jq", ".permissions.push"],
      [
        "gh",
        "issue",
        "create",
        "--title",
        "T",
        "--body",
        "Suggested labels: bug, agent\n\n**Why**\nx",
      ],
    ]);
  });

  test("create fails with gh when the output is not an issue URL", async () => {
    answerEach(["true", "[]", "done"]);
    await expect(githubTracker.createTask({ title: "T", body: "b", labels: [] })).rejects.toThrow(
      "gh issue create failed: not an issue URL: done",
    );
  });

  test("the issues of a named repository pass --repo to every gh call", async () => {
    answerEach(["true", "[]", "https://github.com/enojen/tenbox/issues/95"]);
    const upstream = githubIssues("enojen/tenbox");
    const made = await upstream.createTask({ title: "T", body: "b", labels: [] });
    expect(made.id).toBe(taskId("95"));
    expect(calls[0]).toEqual(["gh", "api", "repos/enojen/tenbox", "--jq", ".permissions.push"]);
    for (const call of calls) {
      if (call[1] !== "api") expect(call.slice(-2)).toEqual(["--repo", "enojen/tenbox"]);
    }
  });
});
