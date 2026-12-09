import { afterEach, expect, test } from "bun:test";
import path from "node:path";
import { z } from "zod";
import { CHECK_TIER } from "../../domain/checks.ts";
import {
  checkFinished,
  decisionMade,
  gatePassed,
  intentWritten,
  noteAdded,
  proofRecorded,
  sessionStarted,
  type TenportEventBody,
  taskClosed,
  taskStarted,
  tryCallMade,
  tryDbQueried,
  tryLogsRead,
  tryScenarioFinished,
  tryWritten,
} from "../../domain/events.ts";
import { laneId, projectId, taskId } from "../../domain/ids.ts";
import {
  handoffWritten,
  LaneSchema,
  type LaneEventBody,
  laneOpened,
  phaseFinished,
  phasePlanned,
  phaseStarted,
  taskAdded,
} from "../../domain/lanes.ts";
import { type NewReport, REPORT_REPOSITORIES } from "../../domain/reports.ts";
import { failedStatus } from "./http.ts";
import { type NewPullRequest, tenport } from "./tenport.ts";

const TENPORT_OPENAPI = path.join(import.meta.dir, "../test/tenport-openapi.json");

const RefSchema = z.object({ $ref: z.string() });
const FieldsSchema = z.object({
  required: z.array(z.string()).default([]),
  properties: z.record(z.string(), z.unknown()),
  additionalProperties: z.unknown().optional(),
});
const TypeNameSchema = z.object({
  properties: z.object({ type: z.object({ enum: z.array(z.string()) }) }),
});
const EventUnionSchema = z.object({
  oneOf: z.array(z.object({ allOf: z.tuple([RefSchema, TypeNameSchema]) })),
});
const ApiSchema = z.object({
  components: z.object({
    schemas: z
      .object({
        TasksEvent: EventUnionSchema,
        LanesEvent: EventUnionSchema,
        ReportedEvent: z.object({ allOf: z.tuple([RefSchema, FieldsSchema]) }),
        NewReport: FieldsSchema.extend({
          properties: z
            .object({ repository: z.object({ enum: z.array(z.string()) }) })
            .catchall(z.unknown()),
        }),
      })
      .catchall(z.unknown()),
  }),
});

type Api = z.infer<typeof ApiSchema>;
type Fields = z.infer<typeof FieldsSchema>;

async function readApi(): Promise<Api> {
  const json = await Bun.file(TENPORT_OPENAPI).json();
  return ApiSchema.parse(json);
}

function schemaOfRef(api: Api, ref: string): Fields {
  const name = ref.replace("#/components/schemas/", "");
  return FieldsSchema.parse(api.components.schemas[name]);
}

type EventUnion = z.infer<typeof EventUnionSchema>;

function eventTypes(api: Api): Map<string, Fields> {
  const { TasksEvent, LanesEvent } = api.components.schemas;
  return new Map([...typesOfUnion(api, TasksEvent), ...typesOfUnion(api, LanesEvent)]);
}

function typesOfUnion(api: Api, union: EventUnion): [string, Fields][] {
  const variants = union.oneOf.map((variant) => {
    const [ref, typeName] = variant.allOf;
    const fields = schemaOfRef(api, ref.$ref);
    return typeName.properties.type.enum.map((type): [string, Fields] => [type, fields]);
  });
  return variants.flat();
}

const task = { project: projectId("k7f3qa"), task: taskId("TEN-1") };
const started = { ...task, branch: "feat/TEN-1", base: "main" };
const sha = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
const finished = { ...task, sha, tier: CHECK_TIER.fast, ok: true, summary: "all 1 check(s) pass" };
const timed = { started_at: "2026-12-08T11:54:46.254008376Z", duration_ms: 3, scenario: 1 };
const sentTaskEvents: TenportEventBody[] = [
  taskStarted(started),
  taskClosed(task),
  checkFinished(finished),
  sessionStarted({ ...task, session: "s1", source: "startup" }),
  intentWritten({ ...task, goal: "g", behaviours: ["b"], new_files: ["a.ts"] }),
  decisionMade({ ...task, text: "d" }),
  noteAdded({ ...task, text: "n" }),
  proofRecorded({ ...task, behaviour: "b", file: "a.test.ts", test: "t", failure: "f" }),
  tryWritten({ ...task, none: true, reason: "r" }),
  tryCallMade({
    ...task,
    sha,
    method: "GET",
    path: "/",
    body: null,
    status: 200,
    answer: "a",
    ...timed,
  }),
  tryDbQueried({ ...task, sha, sql: "select 1", rows: [], error: null, ...timed }),
  tryDbQueried({ ...task, sha, sql: "select", rows: [], error: "syntax error", ...timed }),
  tryLogsRead({ ...task, sha, since: null, lines: [], scenario: 1 }),
  tryScenarioFinished({ ...task, sha, scenario: 1, text: "s", ok: true, errors: [] }),
  gatePassed({ ...task, sha }),
];

const lane = { organization: "o-k3x9qa", lane: laneId("thin-tenbox") };
const sentLaneEvents: LaneEventBody[] = [
  laneOpened({ ...lane, goal: "g" }),
  phasePlanned({ ...lane, phase: 1, name: "n", done_when: "d" }),
  phaseStarted({ ...lane, phase: 1 }),
  phaseFinished({ ...lane, phase: 1, evidence: "e" }),
  taskAdded({ ...lane, ...task, phase: 1 }),
  handoffWritten({ ...lane, summary: "s", next: "n", traps: [], open_questions: [] }),
];

const sentEvents: (TenportEventBody | LaneEventBody)[] = [...sentTaskEvents, ...sentLaneEvents];

const fieldsOf = (event: TenportEventBody | LaneEventBody): string[] =>
  Object.keys(event).filter((field) => field !== "type");

test("every event type tenbox sends is one Tenport knows", async () => {
  const api = await readApi();
  const known = [...eventTypes(api).keys()];
  for (const event of sentEvents) expect(known).toContain(event.type);
});

const takesAnyField = (fields: Fields | undefined): boolean =>
  fields?.additionalProperties !== undefined && fields.additionalProperties !== false;

test("every field tenbox sends is a field of its Tenport event, or the event takes any field", async () => {
  const api = await readApi();
  const types = eventTypes(api);
  const closed = sentEvents.filter((event) => !takesAnyField(types.get(event.type)));
  for (const event of closed) {
    const known = Object.keys(types.get(event.type)?.properties ?? {});
    expect(known).toEqual(expect.arrayContaining(fieldsOf(event)));
  }
});

test("every field Tenport needs is in the smallest event tenbox sends", async () => {
  const api = await readApi();
  const types = eventTypes(api);
  for (const event of sentEvents) {
    const needed = types.get(event.type)?.required ?? [];
    expect(fieldsOf(event)).toEqual(expect.arrayContaining(needed));
  }
});

test("Tenport needs the id and the time that tenbox adds to each event", async () => {
  const api = await readApi();
  const [, stamp] = api.components.schemas.ReportedEvent.allOf;
  expect(stamp.required.toSorted()).toEqual(["at", "id"]);
});

const sentReport: NewReport = {
  title: "t",
  why: "w",
  what: "w",
  done: "d",
  evidence: "e",
  labels: [],
  repository: "tenbox",
  task: null,
  project: null,
  tenbox_sha: null,
  from_agent: false,
};

test("every field of a report tenbox sends is one Tenport knows, and none it needs is missing", async () => {
  const api = await readApi();
  const { properties, required } = api.components.schemas.NewReport;
  expect(Object.keys(properties).toSorted()).toEqual(Object.keys(sentReport).toSorted());
  expect(Object.keys(sentReport)).toEqual(expect.arrayContaining(required));
});

test("a report goes to the repositories Tenport knows", async () => {
  const api = await readApi();
  const known = api.components.schemas.NewReport.properties.repository.enum;
  expect(known).toEqual([...REPORT_REPOSITORIES]);
});

const sentPullRequest: NewPullRequest = { ...task, description: "## Intent", ready: false };

test("every field of a pull request tenbox sends is one Tenport knows, and none it needs is missing", async () => {
  const api = await readApi();
  const { properties, required } = schemaOfRef(api, "#/components/schemas/NewPullRequest");
  expect(Object.keys(properties).toSorted()).toEqual(Object.keys(sentPullRequest).toSorted());
  expect(Object.keys(sentPullRequest)).toEqual(expect.arrayContaining(required));
});

test("every field of a lane task that tenbox reads is a field of the Tenport lane task, and each one Tenport needs is read", async () => {
  const api = await readApi();
  const { properties, required } = schemaOfRef(api, "#/components/schemas/LaneTask");
  const read = LaneSchema.shape.phases.element.shape.tasks.element.shape;
  expect(Object.keys(read).toSorted()).toEqual(Object.keys(properties).toSorted());
  expect(Object.keys(read)).toEqual(expect.arrayContaining(required));
});

test("the gate.passed that tenbox reads is a Tenport event with a sha", async () => {
  const api = await readApi();
  const gate = eventTypes(api).get("gate.passed");
  expect(Object.keys(gate?.properties ?? {})).toContain("sha");
});

const HTTP_SERVICE_UNAVAILABLE = 503;

const startEnv = { url: process.env.TENPORT_URL, token: process.env.TENPORT_TOKEN };

afterEach(() => {
  restoreEnv("TENPORT_URL", startEnv.url);
  restoreEnv("TENPORT_TOKEN", startEnv.token);
});

function restoreEnv(name: string, value: string | undefined): void {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

function useTenport(url: string): void {
  process.env.TENPORT_URL = url;
  process.env.TENPORT_TOKEN = "t";
}

function startAgentsServer(statuses: number[]) {
  let requests = 0;
  const server = Bun.serve({
    port: 0,
    fetch() {
      requests += 1;
      const status = statuses.shift();
      if (status !== undefined) return Response.json({ status }, { status });
      return Response.json([]);
    },
  });
  useTenport(`http://localhost:${server.port}`);
  return { requests: () => requests, stop: () => server.stop(true) };
}

test("a failed answer from Tenport is not asked again", async () => {
  const agentsServer = startAgentsServer([HTTP_SERVICE_UNAVAILABLE]);
  const status = await tenport.listAgents().catch(failedStatus);
  agentsServer.stop();
  expect([status, agentsServer.requests()]).toEqual([HTTP_SERVICE_UNAVAILABLE, 1]);
});

test("without TENPORT_URL and TENPORT_TOKEN there is no request: no-tenport", async () => {
  delete process.env.TENPORT_URL;
  await expect(tenport.listAgents()).rejects.toMatchObject({ code: "no-tenport" });
});
