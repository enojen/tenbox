import { expect, test } from "bun:test";
import path from "node:path";

const SKILL_FILE = path.join(import.meta.dir, "..", "..", "skills", "tenbox", "SKILL.md");

test("the skill does not tell a worker to rerun the full tier: it reads the error in its context", async () => {
  const skill = await Bun.file(SKILL_FILE).text();
  expect(skill).not.toContain("tenbox check <id> --tier full");
  expect(skill).toContain("its context shows the failed check with the end of its");
});
