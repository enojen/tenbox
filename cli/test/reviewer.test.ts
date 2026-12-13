import { expect, test } from "bun:test";
import path from "node:path";

const REVIEWER_FILE = path.join(import.meta.dir, "..", "..", "agents", "reviewer.md");

test("the reviewer makes a no Try an item to fix when the diff changes what the project shows over HTTP", async () => {
  const text = await Bun.file(REVIEWER_FILE).text();
  const reviewer = text.replace(/\s+/g, " ");
  expect(reviewer).toContain("the last `try.written` event the Try record");
  expect(reviewer).toContain("whether it has a `try:` section");
  expect(reviewer).toContain("a no Try is an item to fix");
  expect(reviewer).toContain("Tests in the project are no reason for a no Try");
});
