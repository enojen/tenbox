import { expect, test } from "bun:test";
import path from "node:path";
import { z } from "zod";
import { type TenportEventBody, taskClosed, taskStarted } from "../../domain/events.ts";
import { projectId, taskId } from "../../domain/ids.ts";
import { failedStatus } from "./http.ts";
import { tenport } from "./tenport.ts";

const TENPORT_OPENAPI = path.join(import.meta.dir, "../test/tenport-openapi.json");

const RefSchema = z.object({ $ref: z.string() });
const FieldsSchema = z.object({
  required: z.array(z.string()).default([]),
  properties: z.record(z.string(), z.unknown()),
});
const TypeNameSchema = z.object({
  properties: z.object({ type: z.object({ enum: z.array(z.string()) }) }),
});
const ApiSchema = z.object({
  components: z.object({
    schemas: z
      .object({
        TasksEvent: z.object({
          oneOf: z.array(z.object({ allOf: z.tuple([RefSchema, TypeNameSchema]) })),
        }),
        ReportedEvent: z.object({ allOf: z.tuple([RefSchema, FieldsSchema]) }),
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

function eventTypes(api: Api): Map<string, Fields> {
  const variants = api.components.schemas.TasksEvent.oneOf.map((variant) => {
    const [ref, typeName] = variant.allOf;
    const fields = schemaOfRef(api, ref.$ref);
    return typeName.properties.type.enum.map((type): [string, Fields] => [type, fields]);
  });
  return new Map(variants.flat());
}

const task = { project: projectId("k7f3qa"), task: taskId("TEN-1") };
const fullEvents: TenportEventBody[] = [taskStarted({ ...task, title: "Login" }), taskClosed(task)];
const smallestEvents: TenportEventBody[] = [
  taskStarted({ ...task, title: undefined }),
  taskClosed(task),
];

const fieldsOf = (event: TenportEventBody): string[] =>
  Object.keys(event).filter((field) => field !== "type");

test("every event type tenbox sends is one Tenport knows", async () => {
  const api = await readApi();
  const known = [...eventTypes(api).keys()];
  for (const event of fullEvents) expect(known).toContain(event.type);
});

test("every field tenbox sends is a field of its Tenport event", async () => {
  const api = await readApi();
  const types = eventTypes(api);
  for (const event of fullEvents) {
    const known = Object.keys(types.get(event.type)?.properties ?? {});
    expect(known).toEqual(expect.arrayContaining(fieldsOf(event)));
  }
});

test("every field Tenport needs is in the smallest event tenbox sends", async () => {
  const api = await readApi();
  const types = eventTypes(api);
  for (const event of smallestEvents) {
    const needed = types.get(event.type)?.required ?? [];
    expect(fieldsOf(event)).toEqual(expect.arrayContaining(needed));
  }
});

test("Tenport needs the id and the time that tenbox adds to each event", async () => {
  const api = await readApi();
  const [, stamp] = api.components.schemas.ReportedEvent.allOf;
  expect(stamp.required.toSorted()).toEqual(["at", "id"]);
});

const HTTP_SERVICE_UNAVAILABLE = 503;
const HTTP_NOT_FOUND = 404;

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
  const tenportServer = { url: `http://localhost:${server.port}`, token: "t" };
  return { tenportServer, requests: () => requests, stop: () => server.stop(true) };
}

test("a 503 from Tenport is asked again, and the next answer is returned", async () => {
  const agentsServer = startAgentsServer([HTTP_SERVICE_UNAVAILABLE]);
  const agents = await tenport.listAgents(agentsServer.tenportServer);
  agentsServer.stop();
  expect([agents, agentsServer.requests()]).toEqual([[], 2]);
});

test("a 404 from Tenport is not asked again", async () => {
  const agentsServer = startAgentsServer([HTTP_NOT_FOUND]);
  const request = tenport.listAgents(agentsServer.tenportServer);
  const status = await request.catch(failedStatus);
  expect(status).toBe(HTTP_NOT_FOUND);
  agentsServer.stop();
  expect(agentsServer.requests()).toBe(1);
});

const TENPORT_START_MS = 500;

test("a Tenport that does not take connections yet is asked again", async () => {
  const probe = Bun.serve({ port: 0, fetch: () => Response.json([]) });
  const port = Number(probe.port);
  probe.stop(true);
  const agents = tenport.listAgents({ url: `http://localhost:${port}`, token: "t" });
  await Bun.sleep(TENPORT_START_MS);
  const started = Bun.serve({ port, fetch: () => Response.json([]) });
  const listed = await agents;
  started.stop(true);
  expect(listed).toEqual([]);
});
