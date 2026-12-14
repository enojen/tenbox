import { afterEach, beforeEach, expect, test } from "bun:test";
import path from "node:path";
import { tenbox } from "../test/cli.ts";
import { makeTempProject, type TempProject } from "../test/tempProject.ts";
import { type FakeTenport, REPORT_ID, startFakeTenport, TENPORT_TOKEN } from "../test/tenport.ts";

const USAGE_EXIT = 2;
const FAILURE_EXIT = 1;
const HTTP_BAD_REQUEST = 400;
const FULL_SHA = /^[0-9a-f]{40}$/;

const text = {
  title: "tenbox check loses the output of a failed check",
  why: "The agent cannot see why the check failed.",
  what: "Keep the output of each run in the check log.",
  done: "A failed check has its output in .tenbox/checks/<name>.log.",
  evidence: "$ tenbox check T-1\nfailed: exit 1, the log is empty",
};

const draft = [
  "--title",
  text.title,
  "--why",
  text.why,
  "--what",
  text.what,
  "--done",
  text.done,
  "--evidence",
  text.evidence,
];

let project: TempProject;
let tenport: FakeTenport;
let env: Record<string, string>;

beforeEach(async () => {
  project = await makeTempProject({ "tenbox.yaml": "project: demo\n" });
  tenport = startFakeTenport();
  env = { TENPORT_URL: tenport.url, TENPORT_TOKEN, CLAUDECODE: "" };
});

afterEach(async () => {
  tenport.stop();
  await project.remove();
});

const reports = () => tenport.requests().filter((request) => request.path === "/reports");

test("sends the flags, the project id and the tenbox sha to POST /reports and prints the report", async () => {
  const run = await tenbox(["report", ...draft, "--label", "cli"], project.mainDir, env);

  expect(run.exitCode).toBe(0);
  expect(run.json).toEqual({ ok: true, report: REPORT_ID, state: "new" });
  expect(run.err).toContain(`report ${REPORT_ID} waits in Tenport`);
  const [request] = reports();
  expect(request?.method).toBe("POST");
  expect(request?.authorization).toBe(`Bearer ${TENPORT_TOKEN}`);
  expect(request?.body).toEqual({
    ...text,
    labels: ["cli"],
    repository: "tenbox",
    task: null,
    project: "k7f3qa",
    tenbox_sha: expect.stringMatching(FULL_SHA),
    from_agent: false,
  });
});

test("inside a task worktree it sends the task id", async () => {
  await tenbox(["start", "T-1", "--no-claude", "--no-setup"], project.mainDir);
  const taskWorktree = path.join(project.wtRoot, "demo", "T-1");

  const run = await tenbox(["report", ...draft], taskWorktree, env);

  expect(run.exitCode).toBe(0);
  expect(reports()[0]?.body).toMatchObject({ task: "T-1", project: "k7f3qa" });
});

test("inside a Claude Code session it sends from_agent", async () => {
  await tenbox(["report", ...draft], project.mainDir, { ...env, CLAUDECODE: "1" });

  expect(reports()[0]?.body).toMatchObject({ from_agent: true });
});

test("--repo tenyard sends the report for Tenyard; another name is a usage error", async () => {
  await tenbox(["report", ...draft, "--repo", "tenyard"], project.mainDir, env);
  const other = await tenbox(["report", ...draft, "--repo", "other"], project.mainDir, env);

  expect(reports().map((request) => request.body)).toEqual([
    expect.objectContaining({ repository: "tenyard" }),
  ]);
  expect(other.exitCode).toBe(USAGE_EXIT);
  expect(other.json.error).toBe("--repo must be tenbox or tenyard");
});

test("--json is the draft instead of the flags", async () => {
  const json = JSON.stringify({ ...text, labels: ["docs"] });

  const run = await tenbox(["report", "--json", json], project.mainDir, env);

  expect(run.exitCode).toBe(0);
  expect(reports()[0]?.body).toMatchObject({ ...text, labels: ["docs"] });
});

test("a bad draft goes to Tenport as it is, and its 400 is the error", async () => {
  const withoutEvidence = draft.slice(0, -1);
  const detail = "evidence cannot be empty";
  tenport.answerNext(HTTP_BAD_REQUEST, { code: "bad-request", detail });

  const run = await tenbox(["report", ...withoutEvidence, " "], project.mainDir, env);

  expect(run.exitCode).toBe(FAILURE_EXIT);
  expect(run.json).toMatchObject({ code: "http" });
  expect(String(run.json.error)).toContain(detail);
  expect(reports()[0]?.body).toMatchObject({ evidence: " " });
});

test("a missing section is left out of the draft that goes to Tenport", async () => {
  await tenbox(["report", "--title", "T"], project.mainDir, env);

  expect(reports()[0]?.body).toMatchObject({ title: "T", labels: [] });
  expect(reports()[0]?.body).not.toHaveProperty("why");
});

test("--json that is not a JSON object is refused before any request", async () => {
  const run = await tenbox(["report", "--json", "[1]"], project.mainDir, env);

  expect(run.exitCode).toBe(USAGE_EXIT);
  expect(run.json).toMatchObject({ code: "usage" });
  expect(tenport.requests()).toEqual([]);
});
