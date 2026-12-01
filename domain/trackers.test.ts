import { expect, test } from "bun:test";
import { labelsIntoBody, oldestFirst } from "./trackers.ts";

test("labelsIntoBody moves the labels to the first line of the body; none stays as it is", () => {
  const task = { title: "T", body: "**Why**\nx", labels: ["bug", "agent"] };
  expect(labelsIntoBody(task)).toEqual({
    title: "T",
    body: "Suggested labels: bug, agent\n\n**Why**\nx",
    labels: [],
  });
  const bare = { title: "T", body: "b", labels: [] };
  expect(labelsIntoBody(bare)).toBe(bare);
});

test("oldestFirst sorts the comments by their ISO 8601 date and keeps the input as it is", () => {
  const newer = { author: "a", date: "2026-02-01T00:00:00Z", body: "second" };
  const older = { author: "b", date: "2026-01-01T00:00:00Z", body: "first" };
  const comments = [newer, older];
  expect(oldestFirst(comments)).toEqual([older, newer]);
  expect(comments).toEqual([newer, older]);
});
