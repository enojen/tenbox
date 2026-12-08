import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import path from "node:path";
import { tenbox } from "../test/cli.ts";
import { exists } from "../test/helpers.ts";
import { makeTempProject, type TempProject } from "../test/tempProject.ts";
import { type FakeTenport, startFakeTenport } from "../test/tenport.ts";
import { ORGANIZATION, PROJECT_ID } from "../test/tenportLanes.ts";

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

const laneEventTypes = () => tenport.lanes.events.map((event) => event.type);

beforeEach(async () => {
  project = await makeTempProject({ "tenbox.yaml": "project: demo\n" });
  tenport = startFakeTenport();
  tenport.use();
  cwd = project.root;
  laneDir = path.join(project.tenboxHome, "lanes", LANE);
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

  test("with two organizations it needs --organization", async () => {
    tenport.lanes.organizations.push({ id: OTHER_ORGANIZATION, name: "other", role: "member" });
    const run = await openLane();
    expect(run.exitCode).toBe(FAILURE_EXIT);
    expect(run.json).toMatchObject({
      code: "organization-needed",
      details: { organizations: [ORGANIZATION, OTHER_ORGANIZATION] },
    });
    expect(tenport.lanes.events).toEqual([]);
  });

  test("--organization picks one of the organizations of the user", async () => {
    tenport.lanes.organizations.push({ id: OTHER_ORGANIZATION, name: "other", role: "member" });
    const args = ["lane", "open", LANE, "--goal", "g", "--organization", OTHER_ORGANIZATION];
    const run = await tenbox(args, cwd);
    expect(run.json).toMatchObject({ ok: true, organization: OTHER_ORGANIZATION });
  });

  test("--organization of which the user is not a member is not-member", async () => {
    const args = ["lane", "open", LANE, "--goal", "g", "--organization", OTHER_ORGANIZATION];
    const run = await tenbox(args, cwd);
    expect(run.json).toMatchObject({ ok: false, code: "not-member" });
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
    const created = tenport.requests().find((request) => request.path === "/tasks");
    expect(created?.body).toEqual({
      title: "Cancel a booking",
      description: "A cancelled booking frees its slot.",
    });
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
    expect(run.json).toMatchObject({ ok: false, code: "phase-finished" });
    expect(tenport.lanes.createdTasks).toBe(0);
  });

  test("a phase the lane does not have opens no task", async () => {
    await openLane();
    const run = await newTask("4");
    expect(run.json).toMatchObject({ ok: false, code: "no-phase" });
    expect(tenport.lanes.createdTasks).toBe(0);
  });

  test("a project that is not in the organization opens no task", async () => {
    await openLane();
    await planPhase("Events");
    const args = ["task", "new", "--project", "other", "--title", "t", "--description", "d"];
    const run = await tenbox([...args, "--lane", LANE, "--phase", "1"], cwd);
    expect(run.json).toMatchObject({ ok: false, code: "no-project" });
    expect(tenport.lanes.createdTasks).toBe(0);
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

  test("outside a lane dir it is not-in-lane-dir", async () => {
    const run = await tenbox(["handoff", "--summary", "s", "--next", "n"], cwd);
    expect(run.json).toMatchObject({ ok: false, code: "not-in-lane-dir" });
    expect(tenport.requests()).toEqual([]);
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
    });
  });

  test("a lane with no handoff shows handoff null", async () => {
    await openLane();
    const run = await tenbox(["lane", "show", LANE], cwd);
    expect(run.json).toMatchObject({ ok: true, phases: [], handoff: null });
  });
});
