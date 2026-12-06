import { expect, test } from "bun:test";
import { cardPollMsOf } from "./env.ts";

test("TENBOX_CARD_POLL_MS gives the poll time of tenbox ask", () => {
  expect(cardPollMsOf("50")).toBe(50);
});

test("a missing, non-number or non-positive TENBOX_CARD_POLL_MS falls back to 10000", () => {
  for (const raw of [undefined, "", "abc", "0", "-5"]) expect(cardPollMsOf(raw)).toBe(10_000);
});
