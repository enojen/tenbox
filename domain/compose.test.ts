import { expect, test } from "bun:test";
import {
  composeAddress,
  composeOf,
  composeProjectName,
  composeWithImage,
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

test("the image replaces build, and a service with an image keeps it", () => {
  const compose = composeWithImage(composeOf(supported), "demo:abc");
  expect(compose.services.api).toEqual({
    image: "demo:abc",
    environment: { PORT: "3000" },
    ports: ["8080:3000"],
    healthcheck: { test: ["CMD", "true"] },
    depends_on: ["db"],
  });
  expect(compose.services.db).toEqual({ image: "postgres:17" });
});

test("the address is localhost with the first published host port", () => {
  const compose = (ports: (string | number)[]) =>
    composeOf({ services: { db: { image: "x" }, api: { image: "y", ports } } });
  expect(composeAddress(compose(["8080:3000"]))).toBe("http://localhost:8080");
  expect(composeAddress(compose(["127.0.0.1:9000:3000/tcp"]))).toBe("http://localhost:9000");
  expect(composeAddress(compose([3000, "8081:80"]))).toBe("http://localhost:8081");
  expect(() => composeAddress(compose([3000]))).toThrow(
    expect.objectContaining({ code: "compose-unsupported" }),
  );
});

test("the image and the compose project are named from the project, the sha and the task", () => {
  expect(tryImage({ project: "Demo", sha: "abc" })).toBe("demo:abc");
  expect(composeProjectName({ project: "Demo", task: taskId("TEN-1") })).toBe("tenbox-demo-ten-1");
});
