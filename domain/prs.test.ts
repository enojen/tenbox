import { expect, test } from "bun:test";
import { CHECK_TIER, type CheckResult, type CheckTier } from "./checks.ts";
import { CI_STATE, type CiCheck, ciState, prBody } from "./prs.ts";

const checkResult = (tier: CheckTier, summary: string): CheckResult => ({
  ok: true,
  task: "T-1",
  worktree: "/wt/p/T-1",
  commit: "abc",
  checks: [],
  summary,
  file: "checks.json",
  tier,
});

const fast = checkResult(CHECK_TIER.fast, "all 2 check(s) pass");
const full = checkResult(CHECK_TIER.full, "e2e: failed with exit 1, log e2e.log");

test("prBody gives the summary of each tier under one Checks heading", () => {
  expect(prBody([fast, full])).toBe(
    "## Checks\n\n### fast tier\n\nall 2 check(s) pass\n\n### full tier\n\ne2e: failed with exit 1, log e2e.log",
  );
});

test("prBody leaves out what is missing", () => {
  expect(prBody([])).toBe("");
  expect(prBody([fast])).toBe("## Checks\n\n### fast tier\n\nall 2 check(s) pass");
});

const ciCheck = (name: string, state: string): CiCheck => ({
  name,
  state,
  time: "1m",
  url: `https://x/${name}`,
});

test("ciState is pending while a check is pending", () => {
  expect(ciState([ciCheck("a", "pass"), ciCheck("b", "pending")])).toBe(CI_STATE.pending);
});

test("ciState is pass for pass and skipping checks", () => {
  expect(ciState([ciCheck("a", "pass"), ciCheck("b", "skipping")])).toBe(CI_STATE.pass);
});

test("ciState is fail for a cancel or fail check, and none for no checks", () => {
  expect(ciState([ciCheck("a", "cancel")])).toBe(CI_STATE.fail);
  expect(ciState([ciCheck("a", "pending"), ciCheck("b", "fail")])).toBe(CI_STATE.fail);
  expect(ciState([])).toBe(CI_STATE.none);
});
