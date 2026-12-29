import { expect, test } from "bun:test";
import path from "node:path";

const SKILL_FILE = path.join(import.meta.dir, "..", "..", "skills", "tenbox", "SKILL.md");
const WORKER_FILE = path.join(import.meta.dir, "..", "..", "agents", "worker.md");

test("the skill does not tell a worker to rerun the full tier: it reads the error in its context", async () => {
  const skill = await Bun.file(SKILL_FILE).text();
  expect(skill).not.toContain("tenbox check <id> --tier full");
  expect(skill).toContain("its context shows the failed check with the end of its");
});

function stepTitles(skill: string): string[] {
  return [...skill.matchAll(/^\d+\. \*\*([^*]+)\.\*\*/gm)].map((match) => match[1] ?? "");
}

test("the skill has no Try step, and the worker agent says nothing of Try", async () => {
  const skill = await Bun.file(SKILL_FILE).text();
  const worker = await Bun.file(WORKER_FILE).text();
  expect(stepTitles(skill)).toEqual([
    "Intent",
    "Code and proofs",
    "Decisions",
    "Fast checks",
    "Review",
    "Note",
    "The gate",
  ]);
  expect(skill).not.toMatch(/\btry\b/i);
  expect(worker).not.toMatch(/\btry\b/i);
});
