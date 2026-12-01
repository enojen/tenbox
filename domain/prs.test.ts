import { expect, test } from "bun:test";
import { taskId } from "./ids.ts";
import { CI_STATE, ciState, PR_STATE, parseCiChecks, prBody, prTitle } from "./prs.ts";

test("prTitle joins id and title, or gives the id alone", () => {
  expect(prTitle(taskId("TB-7"), "tenbox pr")).toBe("TB-7 · tenbox pr");
  expect(prTitle(taskId("TB-7"), null)).toBe("TB-7");
});

const fast = { tier: "fast", summary: "2 checks pass" } as const;
const full = { tier: "full", summary: "e2e: 1 new failure(s)\n  FAIL x" } as const;

test("prBody gives the summary of each tier under one Checks heading", () => {
  expect(prBody([fast, full])).toBe(
    "## Checks\n\n### fast tier\n\n2 checks pass\n\n### full tier\n\ne2e: 1 new failure(s)\n  FAIL x",
  );
});

test("prBody leaves out what is missing", () => {
  expect(prBody([])).toBe("");
  expect(prBody([fast])).toBe("## Checks\n\n### fast tier\n\n2 checks pass");
});

test("PR_STATE holds created, updated, merged and conflict", () => {
  expect(Object.values(PR_STATE)).toEqual(["created", "updated", "merged", "conflict"]);
});

const line = (name: string, state: string) => `${name}\t${state}\t1m\thttps://x/${name}`;

test("parseCiChecks reads name, state, time and url and ignores extra columns", () => {
  const text = `${line("lint", "pass")}\textra\n\n${line("unit", "pending")}\n`;
  expect(parseCiChecks(text)).toEqual([
    { name: "lint", state: "pass", time: "1m", url: "https://x/lint" },
    { name: "unit", state: "pending", time: "1m", url: "https://x/unit" },
  ]);
});

test("ciState is pending while a check is pending", () => {
  const checks = parseCiChecks([line("a", "pass"), line("b", "pending")].join("\n"));
  expect(ciState(checks)).toBe(CI_STATE.pending);
});

test("ciState is pass for pass and skipping lines", () => {
  const checks = parseCiChecks([line("a", "pass"), line("b", "skipping")].join("\n"));
  expect(ciState(checks)).toBe(CI_STATE.pass);
});

test("ciState is fail for a cancel or fail line, and none for no checks", () => {
  expect(ciState(parseCiChecks(line("a", "cancel")))).toBe(CI_STATE.fail);
  expect(ciState(parseCiChecks([line("a", "pending"), line("b", "fail")].join("\n")))).toBe(
    CI_STATE.fail,
  );
  expect(ciState([])).toBe(CI_STATE.none);
});
