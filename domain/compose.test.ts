import { expect, test } from "bun:test";
import { checkRunProjectName, composeBackingServices, composeOf } from "./compose.ts";
import { taskId } from "./ids.ts";

const supported = {
  services: {
    api: {
      build: ".",
      environment: { PORT: "3000" },
      ports: ["8080:3000"],
      healthcheck: { test: ["CMD", "true"] },
      depends_on: ["db"],
    },
    db: { image: "postgres:17" },
  },
};

test("a compose file with only the supported keys is read", () => {
  expect(composeOf(supported)).toEqual(supported);
});

test("a key outside the subset gives compose-unsupported, with the key in the message", () => {
  const service = { services: { api: { build: ".", volumes: ["./data:/data"] } } };
  const topLevel = { services: { api: { build: "." } }, volumes: { data: {} } };
  for (const value of [service, topLevel, "services", { services: [] }, null]) {
    expect(() => composeOf(value)).toThrow(
      expect.objectContaining({ code: "compose-unsupported" }),
    );
  }
  expect(() => composeOf(service)).toThrow("volumes");
  expect(() => composeOf(topLevel)).toThrow("volumes");
});

test("the backing services are the services with image and without build", () => {
  const compose = composeOf({
    services: {
      db: { image: "postgres:17", ports: ["5432:5432"] },
      fake: { image: "fake:1", ports: ["127.0.0.1:8025:8025/tcp"] },
      quiet: { image: "q:1" },
      app: { build: ".", ports: ["3000:3000"] },
    },
  });
  expect(composeBackingServices(compose)).toEqual(["db", "fake", "quiet"]);
  expect(composeBackingServices(composeOf({ services: { app: { build: "." } } }))).toEqual([]);
});

test("a backing service with a host port that differs from the container port is compose-unsupported and named", () => {
  const compose = composeOf({ services: { db: { image: "postgres:17", ports: ["5433:5432"] } } });
  expect(() => composeBackingServices(compose)).toThrow(
    expect.objectContaining({ code: "compose-unsupported" }),
  );
  expect(() => composeBackingServices(compose)).toThrow("db");
});

test("the check run compose project is named from the project and the task", () => {
  const input = { project: "Demo", task: taskId("TEN-1") };
  expect(checkRunProjectName(input)).toBe("tenbox-check-demo-ten-1");
});
