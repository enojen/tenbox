import { expect, test } from "bun:test";
import { taskId } from "./ids.ts";
import { NamesSchema } from "./manifests.ts";
import { sessionName } from "./sessions.ts";

test("sessionName fills the default template and a custom one", () => {
  const custom = NamesSchema.parse({ session: "{id}" });
  expect(sessionName(NamesSchema.parse({}), taskId("TEN-1"))).toBe("tenbox-TEN-1");
  expect(sessionName(custom, taskId("TEN-1"))).toBe("TEN-1");
});
