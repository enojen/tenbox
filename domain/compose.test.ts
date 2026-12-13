import { expect, test } from "bun:test";
import {
  checkRunProjectName,
  composeAddress,
  composeBackingServices,
  composeOf,
  composeProjectName,
  frontServiceName,
  TRY_SIDECAR,
  tryCompose,
  tryImage,
} from "./compose.ts";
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

const sidecarImage = "sidecar:1";

test("the Try compose puts the image in place of build and keeps a service with an image", () => {
  const compose = tryCompose({
    compose: composeOf(supported),
    service: null,
    image: "demo:abc",
    sidecarImage,
    database: null,
  });
  expect(compose.services.api).toEqual({
    image: "demo:abc",
    environment: { PORT: "3000" },
    ports: ["8080:7700", "127.0.0.1::7701"],
    healthcheck: { test: ["CMD", "true"] },
    depends_on: ["db"],
  });
  expect(compose.services.db).toEqual({ image: "postgres:17" });
  expect(compose.volumes).toBeUndefined();
});

test("the try sidecar joins the network of the project and passes the calls on to its container port", () => {
  const compose = tryCompose({
    compose: composeOf(supported),
    service: null,
    image: "demo:abc",
    sidecarImage,
    database: null,
  });
  expect(compose.services[TRY_SIDECAR.service]).toEqual({
    image: "sidecar:1",
    network_mode: "service:api",
    command: [
      "--proxy-listen",
      "0.0.0.0:7700",
      "--listen",
      "0.0.0.0:7701",
      "--project",
      "127.0.0.1:3000",
    ],
  });
});

test("the project keeps its other published ports, and the proxied one goes through the try sidecar", () => {
  const compose = composeOf({
    services: { api: { build: ".", ports: [9229, "8080:3000", "9090:9090"] } },
  });
  const tried = tryCompose({
    compose,
    service: null,
    image: "demo:abc",
    sidecarImage,
    database: null,
  });
  expect(tried.services.api?.ports).toEqual(["8080:7700", "127.0.0.1::7701", 9229, "9090:9090"]);
});

test("a Try database is a volume of its service, read only in the try sidecar", () => {
  const database = { service: "api", path: "/data/demo.db" };
  const tried = tryCompose({
    compose: composeOf(supported),
    service: null,
    image: "demo:abc",
    sidecarImage,
    database,
  });
  expect(tried.services.api?.volumes).toEqual(["try-database:/data"]);
  const sidecar = tried.services[TRY_SIDECAR.service];
  expect(sidecar?.volumes).toEqual(["try-database:/data:ro"]);
  expect(sidecar?.command?.slice(-2)).toEqual(["--database", "sqlite:///data/demo.db"]);
  expect(tried.volumes).toEqual({ "try-database": {} });
});

test("the front service is the service with build that publishes a host port", () => {
  expect(frontServiceName(composeOf(supported), null)).toBe("api");
});

test("the address is localhost with the first published host port of the service with build", () => {
  const compose = (ports: (string | number)[]) =>
    composeOf({
      services: { db: { image: "x", ports: ["5432:5432"] }, api: { build: ".", ports } },
    });
  expect(composeAddress(compose(["8080:3000"]), null)).toBe("http://localhost:8080");
  expect(composeAddress(compose(["127.0.0.1:9000:3000/tcp"]), null)).toBe("http://localhost:9000");
  expect(composeAddress(compose([3000, "8081:80"]), null)).toBe("http://localhost:8081");
  expect(() => composeAddress(compose([3000]), null)).toThrow(
    expect.objectContaining({ code: "compose-unsupported" }),
  );
});

test("the address is not taken from a service with image when the service with build is listed after it", () => {
  const compose = composeOf({
    services: {
      db: { image: "postgres:17", ports: ["5432:5432"] },
      app: { build: ".", ports: ["3000:3000"] },
    },
  });
  expect(composeAddress(compose, null)).toBe("http://localhost:3000");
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
  expect(composeBackingServices(compose, null)).toEqual(["db", "fake", "quiet"]);
  expect(composeBackingServices(composeOf({ services: { app: { build: "." } } }), null)).toEqual(
    [],
  );
});

test("a backing service with a host port that differs from the container port is compose-unsupported and named", () => {
  const compose = composeOf({ services: { db: { image: "postgres:17", ports: ["5433:5432"] } } });
  expect(() => composeBackingServices(compose, null)).toThrow(
    expect.objectContaining({ code: "compose-unsupported" }),
  );
  expect(() => composeBackingServices(compose, null)).toThrow("db");
});

test("the check run compose project is named from the project and the task, apart from the Try one", () => {
  const input = { project: "Demo", task: taskId("TEN-1") };
  expect(checkRunProjectName(input)).toBe("tenbox-check-demo-ten-1");
  expect(checkRunProjectName(input)).not.toBe(composeProjectName(input));
});

test("the image and the compose project are named from the project, the sha and the task", () => {
  expect(tryImage({ project: "Demo", sha: "abc" })).toBe("demo:abc");
  expect(composeProjectName({ project: "Demo", task: taskId("TEN-1") })).toBe("tenbox-demo-ten-1");
});

const tenportCompose = {
  services: {
    db: { image: "postgres:17", ports: ["5432:5432"] },
    tenport: { image: "ghcr.io/enojen/tenport-try@sha256:abc", ports: ["8080:3000"] },
  },
};

test("a try service with an image is the front service, and the Try uses its image as it is", () => {
  const compose = composeOf(tenportCompose);
  expect(frontServiceName(compose, "tenport")).toBe("tenport");
  expect(composeAddress(compose, "tenport")).toBe("http://localhost:8080");
  const tried = tryCompose({
    compose,
    service: "tenport",
    image: "demo:abc",
    sidecarImage,
    database: null,
  });
  expect(tried.services.tenport?.image).toBe("ghcr.io/enojen/tenport-try@sha256:abc");
  expect(tried.services.tenport?.ports).toEqual(["8080:7700", "127.0.0.1::7701"]);
  expect(tried.services[TRY_SIDECAR.service]?.network_mode).toBe("service:tenport");
});

test("a try service that is not in the compose file is compose-unsupported", () => {
  expect(() => frontServiceName(composeOf(tenportCompose), "api")).toThrow(
    expect.objectContaining({ code: "compose-unsupported" }),
  );
});

test("the try service is not a backing service", () => {
  expect(composeBackingServices(composeOf(tenportCompose), "tenport")).toEqual(["db"]);
});
