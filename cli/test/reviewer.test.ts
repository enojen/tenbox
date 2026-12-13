import { expect, test } from "bun:test";
import path from "node:path";

const REVIEWER_FILE = path.join(import.meta.dir, "..", "..", "agents", "reviewer.md");

test("the reviewer reads the Try record and leaves the no Try rule to the code", async () => {
  const text = await Bun.file(REVIEWER_FILE).text();
  const reviewer = text.replace(/\s+/g, " ");
  expect(reviewer).toContain("the last `try.written` event the Try record");
  expect(reviewer).toContain("whether it has a `try:` section");
  expect(reviewer).not.toContain("a no Try is an item to fix");
});
