import { expect, test } from "bun:test";
import path from "node:path";

const REVIEWER_FILE = path.join(import.meta.dir, "..", "..", "agents", "reviewer.md");

test("the reviewer says nothing of Try", async () => {
  const text = await Bun.file(REVIEWER_FILE).text();
  expect(text).not.toMatch(/\btry\b/i);
});
