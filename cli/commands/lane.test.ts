import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import path from "node:path";
import { files } from "../infra/files.ts";
import { git } from "../infra/git.ts";
import { type FakeClaude, makeFakeClaude, tenbox } from "../test/cli.ts";
import { fakeTool } from "../test/fakeTools.ts";
import { exists, readJsonFile } from "../test/helpers.ts";
import { runInProcess } from "../test/inProcess.ts";
import { makeTempProject, type TempProject } from "../test/tempProject.ts";
import { type FakeTenport, startFakeTenport } from "../test/tenport.ts";
import { ORGANIZATION, PROJECT_ID } from "../test/tenportLanes.ts";
import { runSessionEndHook, runSessionStartHook, runStopHook } from "./hook.ts";

const LANE = "thin-tenbox";
const OTHER_ORGANIZATION = "o-p2m8wd";
const FAILURE_EXIT = 1;
const USAGE_EXIT = 2;

let project: TempProject;
let tenport: FakeTenport;
let cwd: string;
let laneDir: string;

const openLane = () => tenbox(["lane", "open", LANE, "--goal", "Tenbox gets thin"], cwd);

const planPhase = (name: string) =>
  tenbox(["phase", "plan", LANE, "--name", name, "--done-when", `${name} is done`], cwd);

const sentOrganizations = () =>
  new Set(
    tenport.requests().map((request) => {
      if (Array.isArray(request.body)) return request.body[0]?.organization;
      return new URLSearchParams(request.query).get("organization") ?? undefined;
    }),
  );

const laneEventTypes = () => tenport.lanes.events.map((event) => event.type);

beforeEach(async () => {
  project = await makeTempProject({ "tenbox.yaml": "project: demo\n" });
  tenport = startFakeTenport();
  tenport.use();
  cwd = project.root;
  laneDir = path.join(project.tenboxHome, "lanes", ORGANIZATION, LANE);
});

afterEach(async () => {
  tenport.stop();
  await project.remove();
});

describe("tenbox lane open", () => {
  test("writes lane.opened in the one organization of the user and makes the lane dir", async () => {
    const run = await openLane();
    expect(run.exitCode).toBe(0);
    expect(run.json).toEqual({
      ok: true,
      organization: ORGANIZATION,
      lane: LANE,
      goal: "Tenbox gets thin",
      lane_dir: laneDir,
    });
    expect(tenport.lanes.events).toMatchObject([
      { type: "lane.opened", organization: ORGANIZATION, lane: LANE, goal: "Tenbox gets thin" },
    ]);
    const made = await exists(laneDir);
    expect(made).toBe(true);
  });

  test("a lane id that exists is Tenport's refusal, and no second lane dir is made", async () => {
    await openLane();
    const run = await openLane();
    expect(run.exitCode).toBe(FAILURE_EXIT);
    expect(run.json).toMatchObject({ ok: false, code: "http" });
    expect(String(run.json.error)).toContain("the lane exists already");
  });

  test("a refused lane makes no lane dir", async () => {
    tenport.lanes.lanes.push({
      organization: ORGANIZATION,
      decisions: [],
      handoff: null,
      projects: [],
      id: LANE,
      goal: "taken",
      opened_at: "2026-12-08T09:00:00Z",
      phases: [],
    });
    await openLane();
    const made = await exists(laneDir);
    expect(made).toBe(false);
  });

  test("a lane id with a capital letter is a usage error", async () => {
    const run = await tenbox(["lane", "open", "Thin", "--goal", "g"], cwd);
    expect(run.exitCode).toBe(USAGE_EXIT);
    expect(tenport.requests()).toEqual([]);
  });

  test("without --organization it sends none and prints the one that Tenport gave", async () => {
    await openLane();
    const [event] = tenport.lanes.events;
    expect(event).toMatchObject({ type: "lane.opened", lane: LANE });
    expect(event).toHaveProperty("organization", ORGANIZATION);
    expect(sentOrganizations()).toEqual(new Set([undefined]));
  });

  test("with two organizations and no --organization it is Tenport's refusal", async () => {
    tenport.lanes.organizations.push({ id: OTHER_ORGANIZATION, name: "other", role: "member" });
    const run = await openLane();
    expect(run.exitCode).toBe(FAILURE_EXIT);
    expect(run.json).toMatchObject({ ok: false, code: "http" });
    expect(String(run.json.error)).toContain(`name an organization: ${ORGANIZATION}`);
    expect(tenport.lanes.events).toEqual([]);
  });

  test("--organization is sent in the event and names the lane dir", async () => {
    tenport.lanes.organizations.push({ id: OTHER_ORGANIZATION, name: "other", role: "member" });
    const args = ["lane", "open", LANE, "--goal", "g", "--organization", OTHER_ORGANIZATION];
    const run = await tenbox(args, cwd);
    expect(run.json).toMatchObject({ ok: true, organization: OTHER_ORGANIZATION });
    expect(sentOrganizations()).toEqual(new Set([OTHER_ORGANIZATION]));
  });

  test("--organization of which the user is not a member is Tenport's refusal", async () => {
    const args = ["lane", "open", LANE, "--goal", "g", "--organization", OTHER_ORGANIZATION];
    const run = await tenbox(args, cwd);
    expect(run.json).toMatchObject({ ok: false, code: "http" });
  });

  test("lane close and lane list send no organization when none is given", async () => {
    await openLane();
    const listed = await tenbox(["lane", "list"], cwd);
    const closed = await tenbox(["lane", "close", LANE, "--reason", "done"], cwd);
    expect(listed.json).toEqual({ ok: true, lanes: expect.any(Array) });
    expect(closed.json).toEqual({ ok: true, lane: LANE, reason: "done" });
    expect(sentOrganizations()).toEqual(new Set([undefined]));
  });
});

describe("tenbox phase", () => {
  test("plan gives each new phase the next number", async () => {
    await openLane();
    const first = await planPhase("Delete the old flow");
    const second = await planPhase("Events");
    expect(first.json).toEqual({
      ok: true,
      lane: LANE,
      phase: 1,
      name: "Delete the old flow",
      done_when: "Delete the old flow is done",
    });
    expect(second.json).toMatchObject({ ok: true, phase: 2 });
  });

  test("plan asks Tenport to plan the phase and prints the number Tenport gives", async () => {
    await openLane();
    const run = await planPhase("Events");
    expect(tenport.lanes.plannedPhases).toEqual([
      {
        path: `/lanes/${LANE}/phases`,
        body: { name: "Events", done_when: "Events is done" },
      },
    ]);
    expect(run.json).toMatchObject({ ok: true, phase: 1 });
  });

  test("start and finish move a phase", async () => {
    await openLane();
    await planPhase("Events");
    const started = await tenbox(["phase", "start", LANE, "1"], cwd);
    const finished = await tenbox(["phase", "finish", LANE, "1", "--evidence", "PR #3"], cwd);
    expect(started.json).toEqual({ ok: true, lane: LANE, phase: 1, state: "started" });
    expect(finished.json).toEqual({ ok: true, lane: LANE, phase: 1, state: "finished" });
    expect(laneEventTypes()).toEqual([
      "lane.opened",
      "lane.phase_planned",
      "lane.phase_started",
      "lane.phase_finished",
    ]);
  });

  test("skip sends lane.phase_skipped with the reason and moves a planned phase", async () => {
    await openLane();
    await planPhase("Events");
    const run = await tenbox(
      ["phase", "skip", LANE, "1", "--reason", "Moved to another lane"],
      cwd,
    );
    expect(run.json).toEqual({ ok: true, lane: LANE, phase: 1, state: "skipped" });
    expect(tenport.lanes.events.at(-1)).toMatchObject({
      type: "lane.phase_skipped",
      organization: ORGANIZATION,
      lane: LANE,
      phase: 1,
      reason: "Moved to another lane",
    });
  });

  test("lane show prints a skipped phase with its reason", async () => {
    await openLane();
    await planPhase("Events");
    await tenbox(["phase", "skip", LANE, "1", "--reason", "Moved to another lane"], cwd);
    const run = await tenbox(["lane", "show", LANE], cwd);
    expect(run.json).toMatchObject({
      phases: [{ phase: 1, state: "skipped", skip_reason: "Moved to another lane" }],
    });
  });

  test("finish of a phase that is not started is Tenport's refusal", async () => {
    await openLane();
    await planPhase("Events");
    const run = await tenbox(["phase", "finish", LANE, "1", "--evidence", "e"], cwd);
    expect(run.json).toMatchObject({ ok: false, code: "http" });
    expect(String(run.json.error)).toContain("the phase is not started");
  });

  test("a phase that is not a whole number is a usage error", async () => {
    const run = await tenbox(["phase", "start", LANE, "one"], cwd);
    expect(run.exitCode).toBe(USAGE_EXIT);
  });
});

describe("tenbox task new", () => {
  const newTask = (phase: string) =>
    tenbox(
      [
        ...["task", "new", "--project", "demo", "--title", "Cancel a booking"],
        ...[
          "--description",
          "A cancelled booking frees its slot.",
          "--lane",
          LANE,
          "--phase",
          phase,
        ],
      ],
      cwd,
    );

  test("opens the task in the tracker and adds it to the phase", async () => {
    await openLane();
    await planPhase("Events");
    const run = await newTask("1");
    expect(run.json).toEqual({
      ok: true,
      task: "T-1",
      project: PROJECT_ID,
      lane: LANE,
      phase: 1,
      url: "https://github.com/enojen/demo/issues/1",
    });
    const sent = tenport.requests().filter((request) => request.method === "POST");
    const created = sent.find((request) => request.path === `/lanes/${LANE}/tasks`);
    expect(created?.body).toEqual({
      phase: 1,
      project_name: "demo",
      title: "Cancel a booking",
      description: "A cancelled booking frees its slot.",
    });
    expect(tenport.requests().some((request) => request.path === "/projects")).toBe(false);
    expect(tenport.lanes.events.at(-1)).toMatchObject({
      type: "lane.task_added",
      lane: LANE,
      phase: 1,
      project: PROJECT_ID,
      task: "T-1",
    });
  });

  test("a finished phase opens no task in the tracker", async () => {
    await openLane();
    await planPhase("Events");
    await tenbox(["phase", "start", LANE, "1"], cwd);
    await tenbox(["phase", "finish", LANE, "1", "--evidence", "e"], cwd);
    const run = await newTask("1");
    expect(run.json).toMatchObject({ ok: false, code: "http" });
    expect(String(run.json.error)).toContain("the phase is finished");
    expect(tenport.lanes.createdTasks).toBe(0);
  });

  test("a phase the lane does not have opens no task", async () => {
    await openLane();
    const run = await newTask("4");
    expect(run.json).toMatchObject({ ok: false, code: "http" });
    expect(String(run.json.error)).toContain("the lane has no such phase");
    expect(tenport.lanes.createdTasks).toBe(0);
  });

  test("a project that is not in the organization opens no task", async () => {
    await openLane();
    await planPhase("Events");
    const args = ["task", "new", "--project", "other", "--title", "t", "--description", "d"];
    const run = await tenbox([...args, "--lane", LANE, "--phase", "1"], cwd);
    expect(run.json).toMatchObject({ ok: false, code: "http" });
    expect(String(run.json.error)).toContain("no project named other");
    expect(tenport.lanes.createdTasks).toBe(0);
  });
});

describe("tenbox task add", () => {
  const addTask = (phase: string, task = "T-7") =>
    tenbox(["task", "add", task, "--project", "demo", "--lane", LANE, "--phase", phase], cwd);

  test("adds a task that exists to the phase and opens no task in the tracker", async () => {
    await openLane();
    await planPhase("Events");
    const run = await addTask("1");
    expect(run.json).toEqual({ ok: true, task: "T-7", project: PROJECT_ID, lane: LANE, phase: 1 });
    expect(tenport.lanes.createdTasks).toBe(0);
    const sent = tenport.requests().find((request) => request.path === `/lanes/${LANE}/tasks`);
    expect(sent?.body).toEqual({
      phase: 1,
      project_name: "demo",
      task: "T-7",
    });
    expect(tenport.requests().some((request) => request.path === "/projects")).toBe(false);
    expect(tenport.lanes.events.at(-1)).toMatchObject({
      type: "lane.task_added",
      lane: LANE,
      phase: 1,
      project: PROJECT_ID,
      task: "T-7",
    });
  });

  test("a task that is in a lane already is refused with the reason of Tenport", async () => {
    await openLane();
    await planPhase("Events");
    await addTask("1");
    const run = await addTask("1");
    expect(run.json).toMatchObject({ ok: false });
    expect(String(run.json.error)).toContain("the task is in a lane already");
  });

  test("a finished or a missing phase is refused with the reason of Tenport", async () => {
    await openLane();
    await planPhase("Events");
    await tenbox(["phase", "start", LANE, "1"], cwd);
    await tenbox(["phase", "finish", LANE, "1", "--evidence", "e"], cwd);
    const finished = await addTask("1");
    const missing = await addTask("4");
    expect(finished.json).toMatchObject({ ok: false, code: "http" });
    expect(String(finished.json.error)).toContain("the phase is finished");
    expect(missing.json).toMatchObject({ ok: false, code: "http" });
    expect(String(missing.json.error)).toContain("the lane has no such phase");
    expect(tenport.lanes.events.some((event) => event.type === "lane.task_added")).toBe(false);
  });

  test("an unknown project sends nothing", async () => {
    await openLane();
    await planPhase("Events");
    const args = ["task", "add", "T-7", "--project", "other", "--lane", LANE, "--phase", "1"];
    const unknown = await tenbox(args, cwd);
    expect(unknown.json).toMatchObject({ ok: false, code: "http" });
    expect(String(unknown.json.error)).toContain("no project named other");
    expect(tenport.lanes.events.some((event) => event.type === "lane.task_added")).toBe(false);
  });
});

describe("tenbox task after", () => {
  const after = (task: string, ...extra: string[]) =>
    tenbox(
      ["task", "after", task, "--project", "demo", "--on", "demo/T-1", "--lane", LANE, ...extra],
      cwd,
    );

  async function twoTasks(): Promise<void> {
    await openLane();
    await planPhase("Events");
    await tenbox(["task", "add", "T-1", "--project", "demo", "--lane", LANE, "--phase", "1"], cwd);
    await tenbox(["task", "add", "T-2", "--project", "demo", "--lane", LANE, "--phase", "1"], cwd);
  }

  test("adds an order with lane.task_after_added", async () => {
    await twoTasks();
    const run = await after("T-2");
    expect(run.json).toEqual({
      ok: true,
      task: "T-2",
      project: PROJECT_ID,
      lane: LANE,
      on_project: PROJECT_ID,
      on_task: "T-1",
      removed: false,
    });
    const sent = tenport
      .requests()
      .find((request) => request.path === `/lanes/${LANE}/task-orders`);
    expect(sent?.body).toEqual({
      project_name: "demo",
      task: "T-2",
      on_project_name: "demo",
      on_task: "T-1",
      removed: false,
    });
    expect(tenport.requests().some((request) => request.path === "/projects")).toBe(false);
    expect(tenport.lanes.events.at(-1)).toMatchObject({
      type: "lane.task_after_added",
      organization: ORGANIZATION,
      lane: LANE,
      project: PROJECT_ID,
      task: "T-2",
      on_project: PROJECT_ID,
      on_task: "T-1",
    });
    const tasks = tenport.lanes.lanes[0]?.phases[0]?.tasks ?? [];
    expect(tasks[1]?.after).toEqual([{ project: PROJECT_ID, task: "T-1" }]);
  });

  test("--remove sends lane.task_after_removed and the order is gone", async () => {
    await twoTasks();
    await after("T-2");
    const run = await after("T-2", "--remove");
    expect(run.json).toMatchObject({ ok: true, removed: true });
    expect(tenport.lanes.events.at(-1)).toMatchObject({
      type: "lane.task_after_removed",
      task: "T-2",
      on_task: "T-1",
    });
    const tasks = tenport.lanes.lanes[0]?.phases[0]?.tasks ?? [];
    expect(tasks[1]?.after).toEqual([]);
  });

  test("Tenport's refusal of an order that exists already holds its reason", async () => {
    await twoTasks();
    await after("T-2");
    const run = await after("T-2");
    expect(run.json).toMatchObject({ ok: false, code: "http" });
    expect(String(run.json.error)).toContain("the task waits for it already");
  });

  test("an unknown project sends nothing, and --on without a slash is a usage error", async () => {
    await twoTasks();
    const unknown = await tenbox(
      ["task", "after", "T-2", "--project", "other", "--on", "demo/T-1", "--lane", LANE],
      cwd,
    );
    const unknownOn = await tenbox(
      ["task", "after", "T-2", "--project", "demo", "--on", "other/T-1", "--lane", LANE],
      cwd,
    );
    const malformed = await tenbox(
      ["task", "after", "T-2", "--project", "demo", "--on", "T-1", "--lane", LANE],
      cwd,
    );
    expect(unknown.json).toMatchObject({ ok: false, code: "http" });
    expect(unknownOn.json).toMatchObject({ ok: false, code: "http" });
    expect(String(unknownOn.json.error)).toContain("no project named other");
    expect(malformed.exitCode).toBe(USAGE_EXIT);
    expect(laneEventTypes().filter((type) => String(type).includes("after"))).toEqual([]);
  });
});

describe("tenbox handoff", () => {
  test("writes the handoff of the lane of the lane dir", async () => {
    await openLane();
    const run = await tenbox(
      [
        ...["handoff", "--summary", "Phase 1 is done", "--next", "Plan phase 2"],
        ...["--trap", "Tenport is not deployed", "--question", "Deploy now?"],
      ],
      laneDir,
    );
    const handoff = {
      summary: "Phase 1 is done",
      next: "Plan phase 2",
      traps: ["Tenport is not deployed"],
      open_questions: ["Deploy now?"],
    };
    expect(run.json).toEqual({ ok: true, lane: LANE, handoff });
    expect(tenport.lanes.events.at(-1)).toMatchObject({ type: "lane.handoff_written", ...handoff });
  });

  test("the lane dir names the organization: with two organizations it needs no --organization", async () => {
    tenport.lanes.organizations.push({ id: OTHER_ORGANIZATION, name: "other", role: "member" });
    const opened = await tenbox(
      ["lane", "open", LANE, "--goal", "g", "--organization", OTHER_ORGANIZATION],
      cwd,
    );
    const otherDir = path.join(project.tenboxHome, "lanes", OTHER_ORGANIZATION, LANE);
    const run = await tenbox(["handoff", "--summary", "s", "--next", "n"], otherDir);
    expect(opened.json).toMatchObject({ lane_dir: otherDir });
    expect(run.json).toMatchObject({ ok: true, lane: LANE });
    expect(tenport.lanes.events.at(-1)).toMatchObject({
      type: "lane.handoff_written",
      organization: OTHER_ORGANIZATION,
    });
  });

  test("outside a lane dir it is not-in-lane-dir", async () => {
    const run = await tenbox(["handoff", "--summary", "s", "--next", "n"], cwd);
    expect(run.json).toMatchObject({ ok: false, code: "not-in-lane-dir" });
    expect(tenport.requests()).toEqual([]);
  });
});

describe("tenbox lane decision", () => {
  const decide = (...args: string[]) => tenbox(["lane", "decision", LANE, ...args], cwd);

  test("writes lane.decision_made for the whole lane, with no phase", async () => {
    await openLane();
    const run = await decide("--text", "Phases are not steps");
    expect(run.exitCode).toBe(0);
    expect(run.json).toEqual({
      ok: true,
      lane: LANE,
      text: "Phases are not steps",
    });
    expect(tenport.lanes.events.at(-1)).toMatchObject({
      type: "lane.decision_made",
      organization: ORGANIZATION,
      lane: LANE,
      text: "Phases are not steps",
    });
    expect(tenport.lanes.events.at(-1)).not.toHaveProperty("phase");
  });

  test("writes the phase of a decision about one phase", async () => {
    await openLane();
    const run = await decide("--text", "The order of phases is free", "--phase", "7");
    expect(run.json).toMatchObject({ ok: true, lane: LANE, phase: 7 });
    expect(tenport.lanes.events.at(-1)).toMatchObject({
      type: "lane.decision_made",
      phase: 7,
      text: "The order of phases is free",
    });
  });

  test("a missing text, a phase that is not a number and an unknown lane fail", async () => {
    await openLane();
    const noText = await decide();
    const badPhase = await decide("--text", "t", "--phase", "x");
    const unknown = await tenbox(["lane", "decision", "other-lane", "--text", "t"], cwd);
    expect(noText.exitCode).toBe(USAGE_EXIT);
    expect(badPhase.exitCode).toBe(USAGE_EXIT);
    expect(unknown.json).toMatchObject({ ok: false });
    expect(laneEventTypes()).toEqual(["lane.opened"]);
  });

  test("lane show passes the decisions through, and the SessionStart prints them after the phases, oldest first, with their level", async () => {
    await openLane();
    await planPhase("Events");
    await decide("--text", "Phases are not steps");
    await decide("--text", "The order of phases is free", "--phase", "1");
    const shown = await tenbox(["lane", "show", LANE], cwd);
    expect(shown.json).toMatchObject({
      ok: true,
      decisions: [
        { text: "Phases are not steps", level: "lane", phase: null },
        { text: "The order of phases is free", level: "phase", phase: 1 },
      ],
    });
    const output = await runSessionStartHook(
      JSON.stringify({ session_id: "s-1", source: "startup", cwd: laneDir }),
    );
    expect(output.hookSpecificOutput?.additionalContext).toBe(
      [
        `Tenbox lane ${LANE}: Tenbox gets thin`,
        "Last handoff: none",
        "Phases:",
        "1. Events (planned): done when Events is done",
        "   Tasks: none",
        "Decisions:",
        "- lane: Phases are not steps",
        "- phase 1: The order of phases is free",
      ].join("\n"),
    );
  });
});

describe("tenbox lane show", () => {
  test("prints the phases with their tasks and the last handoff", async () => {
    await openLane();
    await planPhase("Events");
    await tenbox(["handoff", "--summary", "first", "--next", "n"], laneDir);
    await tenbox(["handoff", "--summary", "second", "--next", "n"], laneDir);
    const run = await tenbox(["lane", "show", LANE], cwd);
    expect(run.json).toEqual({
      ok: true,
      organization: ORGANIZATION,
      lane: LANE,
      goal: "Tenbox gets thin",
      opened_at: "2026-12-08T09:00:00Z",
      decisions: [],
      phases: [
        {
          phase: 1,
          name: "Events",
          done_when: "Events is done",
          state: "planned",
          evidence: null,
          tasks: [],
        },
      ],
      handoff: { summary: "second", next: "n", traps: [], open_questions: [] },
      projects: [],
    });
  });

  test("prints the handoff that Tenport gives in the lane, not one folded from the events", async () => {
    await openLane();
    const handoff = { summary: "from Tenport", next: "n", traps: ["t"], open_questions: [] };
    const lane = tenport.lanes.lanes.find((one) => one.id === LANE);
    if (lane !== undefined) lane.handoff = handoff;
    const run = await tenbox(["lane", "show", LANE], cwd);
    expect(run.json).toMatchObject({ ok: true, handoff });
  });

  test("passes the project name, the title and the url of each task through", async () => {
    await openLane();
    await planPhase("Events");
    const args = ["task", "new", "--project", "demo", "--title", "t", "--description", "d"];
    await tenbox([...args, "--lane", LANE, "--phase", "1"], cwd);
    await tenbox([...args, "--lane", LANE, "--phase", "1"], cwd);
    const titled = tenport.lanes.lanes[0]?.phases[0]?.tasks[0];
    if (titled !== undefined) {
      titled.title = "Put a task in a lane";
      titled.url = "https://github.com/enojen/demo/issues/1";
    }
    const run = await tenbox(["lane", "show", LANE], cwd);
    expect(run.json).toMatchObject({
      phases: [
        {
          tasks: [
            {
              project: PROJECT_ID,
              project_name: "demo",
              task: "T-1",
              state: "not_started",
              title: "Put a task in a lane",
              url: "https://github.com/enojen/demo/issues/1",
            },
            {
              project: PROJECT_ID,
              project_name: "demo",
              task: "T-2",
              state: "not_started",
              title: null,
              url: null,
            },
          ],
        },
      ],
    });
  });

  test("passes the progress of each task through", async () => {
    await openLane();
    await planPhase("Events");
    const args = ["task", "new", "--project", "demo", "--title", "t", "--description", "d"];
    await tenbox([...args, "--lane", LANE, "--phase", "1"], cwd);
    const task = tenport.lanes.lanes[0]?.phases[0]?.tasks[0];
    if (task !== undefined) task.progress = "pr_open";
    const run = await tenbox(["lane", "show", LANE], cwd);
    expect(run.json).toMatchObject({ phases: [{ tasks: [{ progress: "pr_open" }] }] });
  });

  test("a task with a progress that Tenport does not define fails lane show", async () => {
    await openLane();
    await planPhase("Events");
    const args = ["task", "new", "--project", "demo", "--title", "t", "--description", "d"];
    await tenbox([...args, "--lane", LANE, "--phase", "1"], cwd);
    const task = tenport.lanes.lanes[0]?.phases[0]?.tasks[0];
    if (task !== undefined) task.progress = "sleeping";
    const run = await tenbox(["lane", "show", LANE], cwd);
    expect([run.exitCode, run.json.ok]).toEqual([FAILURE_EXIT, false]);
  });

  test("a lane with no handoff shows handoff null", async () => {
    await openLane();
    const run = await tenbox(["lane", "show", LANE], cwd);
    expect(run.json).toMatchObject({ ok: true, phases: [], handoff: null });
  });
});

describe("tenbox lane start", () => {
  let claude: FakeClaude;
  let savedPath: string | undefined;
  let ghCalls: string[][];
  let cloneDir: string;

  const startLane = () => tenbox(["lane", "start", LANE], cwd);

  const addTask = () =>
    tenbox(
      [
        ...["task", "new", "--project", "demo", "--title", "t", "--description", "d"],
        ...["--lane", LANE, "--phase", "1"],
      ],
      cwd,
    );

  const cloneFromMainCheckout = async (args: string[]) => {
    ghCalls.push(args);
    await git.run(["clone", "--quiet", project.mainDir, args[3] ?? ""], project.root);
    return {};
  };

  beforeEach(async () => {
    claude = await makeFakeClaude(project.root);
    savedPath = process.env.PATH;
    process.env.PATH = claude.env.PATH ?? "";
    ghCalls = [];
    fakeTool("gh", cloneFromMainCheckout);
    cloneDir = path.join(laneDir, "demo");
    await openLane();
    await planPhase("Events");
    await addTask();
  });

  afterEach(() => {
    process.env.PATH = savedPath ?? "";
  });

  test("clones the repo of each project of the lane and starts the lane session in the lane dir", async () => {
    const run = await startLane();
    const real = await files.realPath(laneDir);
    const calls = await claude.calls();
    expect(run.json).toEqual({
      ok: true,
      organization: ORGANIZATION,
      lane: LANE,
      lane_dir: laneDir,
      clones: [{ project: PROJECT_ID, repo: "enojen/demo", dir: cloneDir, state: "cloned" }],
      agent: { session: `lane-${LANE}`, state: "started" },
    });
    expect(ghCalls).toEqual([["repo", "clone", "enojen/demo", cloneDir, "--", "--quiet"]]);
    const cloned = await exists(path.join(cloneDir, "tenbox.yaml"));
    expect(cloned).toBe(true);
    expect(calls.at(-1)?.cwd).toBe(real);
    expect(calls.at(-1)?.args).toEqual([
      "--bg",
      "--plugin-dir",
      path.resolve(import.meta.dir, "..", ".."),
      "--permission-mode",
      "auto",
      "-n",
      `lane-${LANE}`,
      "--",
      `/tenbox:lane ${LANE}`,
    ]);
  });

  test("marks the lane dir as trusted in the claude config", async () => {
    await startLane();
    const real = await files.realPath(laneDir);
    const configFile = path.join(project.root, "claude", ".claude.json");
    const config = await readJsonFile(configFile);
    expect(config).toEqual({ projects: { [real]: { hasTrustDialogAccepted: true } } });
  });

  test("a second start pulls the clone and keeps the running session: exists, no second claude --bg", async () => {
    await startLane();
    await files.write(path.join(project.mainDir, "later.txt"), "later\n");
    await git.run(["add", "later.txt"], project.mainDir);
    await git.run(["commit", "-q", "-m", "later"], project.mainDir);
    const real = await files.realPath(laneDir);
    await claude.setSessions([{ id: "bg1", cwd: real, kind: "background", startedAt: 1, pid: 11 }]);
    const run = await startLane();
    const calls = await claude.calls();
    expect(run.json).toMatchObject({
      clones: [{ state: "pulled" }],
      agent: { session: `lane-${LANE}`, state: "exists" },
    });
    expect(ghCalls).toHaveLength(1);
    const pulled = await exists(path.join(cloneDir, "later.txt"));
    expect(pulled).toBe(true);
    expect(calls.filter((call) => call.args[0] === "--bg")).toHaveLength(1);
  });

  test("clones each project that Tenport names in the lane, also one with no task", async () => {
    const lane = tenport.lanes.lanes.find((one) => one.id === LANE);
    lane?.projects.push({ id: "m3m3m3", name: "other", repo: "enojen/other" });
    const run = await startLane();
    const otherDir = path.join(laneDir, "other");
    expect(run.json).toMatchObject({
      ok: true,
      clones: [{ project: PROJECT_ID }, { project: "m3m3m3", repo: "enojen/other", dir: otherDir }],
    });
    expect(ghCalls).toHaveLength(2);
  });
});

describe("tenbox hook session-start in a lane dir", () => {
  const sessionStart = async () => {
    const input = { session_id: "s-1", source: "startup", cwd: laneDir };
    const output = await runSessionStartHook(JSON.stringify(input));
    return output.hookSpecificOutput?.additionalContext ?? "";
  };

  test("prints the lane with the last handoff first, then the phases and their tasks", async () => {
    await openLane();
    await planPhase("Events");
    await planPhase("Lanes");
    const args = ["task", "new", "--project", "demo", "--title", "t", "--description", "d"];
    await tenbox([...args, "--lane", LANE, "--phase", "1"], cwd);
    const handoff = ["handoff", "--summary", "Events are sent", "--next", "Plan the lanes"];
    await tenbox([...handoff, "--trap", "409 is sent", "--question", "Which org?"], laneDir);
    const context = await sessionStart();
    expect(context).toBe(
      [
        `Tenbox lane ${LANE}: Tenbox gets thin`,
        "Last handoff:",
        "Summary: Events are sent",
        "Next: Plan the lanes",
        "Traps:",
        "- 409 is sent",
        "Open questions:",
        "- Which org?",
        "Phases:",
        "1. Events (planned): done when Events is done",
        "   Tasks: demo/T-1 not_started",
        "2. Lanes (planned): done when Lanes is done",
        "   Tasks: none",
      ].join("\n"),
    );
  });

  test("prints the reason after a skipped phase", async () => {
    await openLane();
    await planPhase("Events");
    await tenbox(["phase", "skip", LANE, "1", "--reason", "Moved to another lane"], cwd);
    const context = await sessionStart();
    expect(context).toContain(
      "1. Events (skipped): done when Events is done Skipped: Moved to another lane",
    );
  });

  test("prints the title after the state of a task that has one, and none for one without", async () => {
    await openLane();
    await planPhase("Events");
    const args = ["task", "new", "--project", "demo", "--title", "t", "--description", "d"];
    await tenbox([...args, "--lane", LANE, "--phase", "1"], cwd);
    await tenbox([...args, "--lane", LANE, "--phase", "1"], cwd);
    const titled = tenport.lanes.lanes[0]?.phases[0]?.tasks[1];
    if (titled !== undefined) titled.title = "Put a task in a lane";
    const context = await sessionStart();
    expect(context).toContain(
      "   Tasks: demo/T-1 not_started, demo/T-2 not_started: Put a task in a lane",
    );
  });

  test("prints the progress of each task in place of its state", async () => {
    await openLane();
    await planPhase("Events");
    const args = ["task", "new", "--project", "demo", "--title", "t", "--description", "d"];
    const progresses = ["waiting", "working", "asking", "pr_open", "merged", "closed"];
    for (const _ of progresses) await tenbox([...args, "--lane", LANE, "--phase", "1"], cwd);
    const tasks = tenport.lanes.lanes[0]?.phases[0]?.tasks ?? [];
    tasks.forEach((task, index) => {
      task.state = "started";
      task.progress = progresses[index] ?? "";
    });
    const context = await sessionStart();
    const names = progresses.map((progress, index) => `demo/T-${index + 1} ${progress}`);
    expect(context).toContain(`   Tasks: ${names.join(", ")}`);
    expect(context).not.toContain("started");
  });

  test("prints a task that waits under the task it waits for, as a tree", async () => {
    await openLane();
    await planPhase("Events");
    const args = ["task", "new", "--project", "demo", "--title", "t", "--description", "d"];
    for (const _ of [1, 2, 3, 4]) await tenbox([...args, "--lane", LANE, "--phase", "1"], cwd);
    const waits = (task: string, on: string) =>
      tenbox(
        ["task", "after", task, "--project", "demo", "--on", `demo/${on}`, "--lane", LANE],
        cwd,
      );
    await waits("T-2", "T-1");
    await waits("T-3", "T-1");
    await waits("T-4", "T-2");
    await waits("T-4", "T-3");
    const context = await sessionStart();
    expect(context).toContain(
      [
        "   Tasks:",
        "   - demo/T-1 not_started",
        "     - demo/T-2 not_started",
        "       - demo/T-4 not_started",
        "     - demo/T-3 not_started",
        "       - demo/T-4 not_started",
      ].join("\n"),
    );
  });

  test("a lane with no handoff says so before the phases", async () => {
    await openLane();
    const context = await sessionStart();
    expect(context).toBe(`Tenbox lane ${LANE}: Tenbox gets thin\nLast handoff: none\nPhases:`);
  });

  test("reads the lane in the organization of the lane dir, also when the user has two", async () => {
    await openLane();
    tenport.lanes.organizations.push({ id: OTHER_ORGANIZATION, name: "other", role: "member" });
    const context = await sessionStart();
    expect(context).toStartWith(`Tenbox lane ${LANE}: Tenbox gets thin`);
  });

  test("a lane that Tenport does not give is said in the context, and the session goes on", async () => {
    await files.mkdir(laneDir);
    const context = await sessionStart();
    expect(context).toStartWith(`Tenbox lane ${LANE}: the lane could not be read from Tenport: `);
    expect(context).toContain("404");
  });
});

describe("a lane session ends", () => {
  test("session-end and stop in the lane dir and in a lane clone, after a handoff, start no chain step and write no event", async () => {
    const claude = await makeFakeClaude(project.root);
    const savedPath = process.env.PATH;
    process.env.PATH = claude.env.PATH ?? "";
    await openLane();
    await tenbox(["handoff", "--summary", "s", "--next", "n"], laneDir);
    const cloneDir = path.join(laneDir, "demo");
    await git.run(["clone", "--quiet", project.mainDir, cloneDir], project.root);
    const sent = tenport.events().length;
    const outputs = [];
    for (const dir of [laneDir, cloneDir]) {
      const input = { session_id: "s-1", cwd: dir };
      const ended = await runSessionEndHook(JSON.stringify({ ...input, reason: "other" }));
      const stopped = await runStopHook(JSON.stringify(input));
      outputs.push(ended, stopped);
    }
    const calls = await claude.calls();
    process.env.PATH = savedPath ?? "";
    expect(outputs).toEqual([{}, {}, {}, {}]);
    expect(calls).toEqual([]);
    expect(tenport.events()).toHaveLength(sent);
    const laneEntries = await files.list(laneDir);
    expect(laneEntries).toEqual(["demo"]);
  });
});

describe("tenbox lane list", () => {
  test("prints each lane of the organization with its goal, last event and phases", async () => {
    await openLane();
    await planPhase("Events");
    await planPhase("Lanes");
    await tenbox(["lane", "open", "second-lane", "--goal", "Second goal"], cwd);
    const run = await tenbox(["lane", "list"], cwd);
    expect(run.json).toMatchObject({
      ok: true,
      lanes: [
        {
          lane: LANE,
          goal: "Tenbox gets thin",
          opened_at: "2026-12-08T09:00:00Z",
          phases: [
            { phase: 1, name: "Events", state: "planned" },
            { phase: 2, name: "Lanes", state: "planned" },
          ],
        },
        { lane: "second-lane", goal: "Second goal", phases: [] },
      ],
    });
    expect(run.json).toMatchObject({
      lanes: [{ last_event_at: expect.any(String) }, { last_event_at: expect.any(String) }],
    });
  });

  test("a lane with a skipped phase is listed", async () => {
    tenport.lanes.lanes.push({
      organization: ORGANIZATION,
      decisions: [],
      handoff: null,
      projects: [],
      id: LANE,
      goal: "Tenbox gets thin",
      opened_at: "2026-12-08T09:00:00Z",
      phases: [
        { phase: 1, name: "Old", done_when: "d", state: "skipped", evidence: null, tasks: [] },
      ],
    });
    const run = await tenbox(["lane", "list"], cwd);
    expect(run.json).toMatchObject({
      ok: true,
      lanes: [{ lane: LANE, phases: [{ phase: 1, name: "Old", state: "skipped" }] }],
    });
  });

  test("a lane of another organization is not listed", async () => {
    await openLane();
    tenport.lanes.organizations.push({ id: OTHER_ORGANIZATION, name: "other", role: "member" });
    const run = await tenbox(["lane", "list", "--organization", OTHER_ORGANIZATION], cwd);
    expect(run.json).toEqual({ ok: true, organization: OTHER_ORGANIZATION, lanes: [] });
  });
});

describe("tenbox lane show --text", () => {
  test("prints the text of the lane SessionStart on stdout, not JSON", async () => {
    await openLane();
    await planPhase("Events");
    await tenbox(["handoff", "--summary", "Events are sent", "--next", "Plan the lanes"], laneDir);
    const run = await runInProcess({ args: ["lane", "show", LANE, "--text"], cwd, env: {} });
    expect(run.exitCode).toBe(0);
    expect(run.out).toBe(
      [
        `Tenbox lane ${LANE}: Tenbox gets thin`,
        "Last handoff:",
        "Summary: Events are sent",
        "Next: Plan the lanes",
        "Traps: none",
        "Open questions: none",
        "Phases:",
        "1. Events (planned): done when Events is done",
        "   Tasks: none",
        "",
      ].join("\n"),
    );
  });
});

describe("tenbox hook session-end in a lane dir", () => {
  const sessionEnd = () =>
    runSessionEndHook(JSON.stringify({ session_id: "s-1", cwd: laneDir, reason: "other" }));

  const handoffEvents = () =>
    tenport.lanes.events.filter((event) => event.type === "lane.handoff_written");

  const addTask = () =>
    tenbox(
      ["task", "new", "--project", "demo", "--title", "t", "--description", "d"].concat([
        ...["--lane", LANE, "--phase", "1"],
      ]),
      cwd,
    );

  test("writes a handoff of Tenbox that lists the events after the last handoff", async () => {
    await openLane();
    await planPhase("Events");
    await addTask();
    const output = await sessionEnd();
    expect(output).toEqual({});
    expect(handoffEvents()).toMatchObject([
      {
        organization: ORGANIZATION,
        lane: LANE,
        summary: [
          "Written by Tenbox: the session ended with no handoff.",
          "Events since the last handoff:",
          "- Phase 1 planned: Events",
          "- Task T-1 added to phase 1",
        ].join("\n"),
        next: "Read the events above and ask the user",
        traps: [],
        open_questions: [],
      },
    ]);
  });

  test("writes nothing when the last handoff is the last event", async () => {
    await openLane();
    await planPhase("Events");
    await tenbox(["handoff", "--summary", "s", "--next", "n"], laneDir);
    await sessionEnd();
    expect(handoffEvents()).toHaveLength(1);
  });

  test("writes nothing for a lane with no event after its opening, and writes one handoff for two runs", async () => {
    await openLane();
    await sessionEnd();
    expect(handoffEvents()).toHaveLength(0);
    await planPhase("Events");
    await sessionEnd();
    await sessionEnd();
    expect(handoffEvents()).toHaveLength(1);
  });
});

describe("tenbox lane close", () => {
  const closeLane = (...args: string[]) => tenbox(["lane", "close", LANE, ...args], cwd);

  const skipPhaseOne = () => tenbox(["phase", "skip", LANE, "1", "--reason", "Not needed"], cwd);

  const addTask = () =>
    tenbox(
      [
        ...["task", "new", "--project", "demo", "--title", "t", "--description", "d"],
        ...["--lane", LANE, "--phase", "1"],
      ],
      cwd,
    );

  const closedLane = async () => {
    await openLane();
    await planPhase("Events");
    await addTask();
    await skipPhaseOne();
    await closeLane("--reason", "All the work is merged");
  };

  test("sends lane.closed with the organization, the lane and the reason", async () => {
    await openLane();
    const run = await closeLane("--reason", "All the work is merged");
    expect(run.exitCode).toBe(0);
    expect(run.json).toEqual({
      ok: true,
      lane: LANE,
      reason: "All the work is merged",
    });
    expect(tenport.lanes.events.at(-1)).toMatchObject({
      type: "lane.closed",
      organization: ORGANIZATION,
      lane: LANE,
      reason: "All the work is merged",
    });
  });

  test("a refusal of Tenport is an http error with its reason, and the lane dir stays", async () => {
    await openLane();
    await planPhase("Events");
    const run = await closeLane("--reason", "Done");
    expect(run.exitCode).toBe(FAILURE_EXIT);
    expect(run.json).toMatchObject({ ok: false, code: "http" });
    expect(String(run.json.error)).toContain("a phase of the lane is planned or started");
    const kept = await exists(laneDir);
    expect(kept).toBe(true);
  });

  test("removes nothing on this computer: the lane dir and a file in it stay", async () => {
    await openLane();
    await files.write(path.join(laneDir, "notes.txt"), "x");
    await closeLane("--reason", "Done");
    const entries = await files.list(laneDir);
    expect(entries).toEqual(["notes.txt"]);
  });

  test("without --reason it is a usage error and sends nothing", async () => {
    await openLane();
    const sent = tenport.events().length;
    const run = await closeLane();
    expect(run.exitCode).toBe(USAGE_EXIT);
    expect(tenport.events()).toHaveLength(sent);
  });

  test("lane list leaves out a closed lane, and --all shows it with closed_at", async () => {
    await closedLane();
    await tenbox(["lane", "open", "second-lane", "--goal", "Second goal"], cwd);
    const hidden = await tenbox(["lane", "list"], cwd);
    const all = await tenbox(["lane", "list", "--all"], cwd);
    expect(hidden.json).toMatchObject({ lanes: [{ lane: "second-lane" }] });
    expect(hidden.json.lanes).toHaveLength(1);
    expect(all.json.lanes).toHaveLength(2);
    expect(all.json).toMatchObject({
      lanes: [
        { lane: LANE, closed_at: expect.any(String), close_reason: "All the work is merged" },
        { lane: "second-lane", closed_at: null },
      ],
    });
  });

  test("lane show passes closed_at and close_reason through, and the SessionStart text says when and why", async () => {
    await closedLane();
    const run = await tenbox(["lane", "show", LANE], cwd);
    const input = { session_id: "s-1", source: "startup", cwd: laneDir };
    const output = await runSessionStartHook(JSON.stringify(input));
    const context = output.hookSpecificOutput?.additionalContext ?? "";
    const closedAt = String(run.json.closed_at);
    expect(run.json).toMatchObject({ close_reason: "All the work is merged" });
    expect(closedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    const goalLine = `Tenbox lane ${LANE}: Tenbox gets thin`;
    const closedLine = `Closed on ${closedAt.slice(0, 10)}: All the work is merged`;
    expect(context.split("\n").slice(0, 2)).toEqual([goalLine, closedLine]);
  });

  test("the SessionStart text of an open lane has no Closed line", async () => {
    await openLane();
    const input = { session_id: "s-1", source: "startup", cwd: laneDir };
    const output = await runSessionStartHook(JSON.stringify(input));
    expect(output.hookSpecificOutput?.additionalContext).not.toContain("Closed on");
  });

  test("the SessionEnd hook of a closed lane sends nothing", async () => {
    await closedLane();
    const sent = tenport.events().length;
    const requests = tenport.requests().length;
    const ended = await runSessionEndHook(
      JSON.stringify({ session_id: "s-1", cwd: laneDir, reason: "other" }),
    );
    expect(ended).toEqual({});
    expect(tenport.events()).toHaveLength(sent);
    const newRequests = tenport.requests().slice(requests);
    expect(newRequests.filter((one) => one.method === "POST")).toEqual([]);
  });

  describe("lane start", () => {
    let claude: FakeClaude;
    let savedPath: string | undefined;
    let ghCalls: string[][];

    beforeEach(async () => {
      claude = await makeFakeClaude(project.root);
      savedPath = process.env.PATH;
      process.env.PATH = claude.env.PATH ?? "";
      ghCalls = [];
      fakeTool("gh", (args) => {
        ghCalls.push(args);
        return Promise.resolve({});
      });
    });

    afterEach(() => {
      process.env.PATH = savedPath ?? "";
    });

    test("refuses a closed lane with lane-closed before it clones or starts anything", async () => {
      await closedLane();
      const run = await tenbox(["lane", "start", LANE], cwd);
      const calls = await claude.calls();
      expect(run.exitCode).toBe(FAILURE_EXIT);
      expect(run.json).toMatchObject({ ok: false, code: "lane-closed" });
      expect(String(run.json.error)).toContain("All the work is merged");
      expect(ghCalls).toEqual([]);
      expect(calls).toEqual([]);
      const entries = await files.list(laneDir);
      expect(entries).toEqual([]);
    });
  });
});
