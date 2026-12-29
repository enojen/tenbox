import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import path from "node:path";
import { AGENT_KIND, type Agent } from "../../domain/agents.ts";
import { files } from "../infra/files.ts";
import { tenbox } from "../test/cli.ts";
import { makeTempProject, type TempProject } from "../test/tempProject.ts";
import {
  type FakeTenport,
  LOGIN_CHANGED,
  startFakeTenport,
  TENPORT_TOKEN,
} from "../test/tenport.ts";

const USAGE_EXIT = 2;
const LOGIN = JSON.stringify({ claudeAiOauth: { accessToken: "SECRET-LOGIN" } });

interface NamedAgent {
  id: string;
  name: string;
  default: boolean;
}

const agentOf = (input: NamedAgent): Agent => ({ ...input, kind: AGENT_KIND, login: null });

let project: TempProject;
let claudeDir: string;
let env: Record<string, string>;
let tenport: FakeTenport;

beforeEach(async () => {
  project = await makeTempProject({ "tenbox.yaml": "project: demo\n" });
  claudeDir = path.join(project.root, "claude");
  tenport = startFakeTenport();
  env = { TENPORT_URL: tenport.url, TENPORT_TOKEN };
  await files.write(path.join(claudeDir, ".credentials.json"), LOGIN);
});

afterEach(async () => {
  tenport.stop();
  await project.remove();
});

const agentCommand = (args: string[]) => tenbox(["agent", ...args], project.mainDir, env);

const puts = () => tenport.requests().filter((request) => request.method === "PUT");

describe("agent add", () => {
  test("adds a claude-code agent in Tenport and prints it", async () => {
    const added = await agentCommand(["add", "personal"]);

    expect(added.exitCode).toBe(0);
    expect(tenport.requests()).toEqual([
      {
        method: "POST",
        path: "/agents",
        query: "",
        authorization: `Bearer ${TENPORT_TOKEN}`,
        body: { kind: "claude-code", name: "personal" },
      },
    ]);
    expect(added.json).toEqual({
      ok: true,
      agent: agentOf({ id: "a-1", name: "personal", default: true }),
    });
  });

  test("a name that exists is agent-exists", async () => {
    tenport.agents.push(agentOf({ id: "a-1", name: "personal", default: true }));

    const added = await agentCommand(["add", "personal"]);

    expect(added.exitCode).toBe(1);
    expect(added.json.code).toBe("agent-exists");
  });

  test("without a name it is a usage error", async () => {
    const added = await agentCommand(["add"]);

    expect(added.exitCode).toBe(USAGE_EXIT);
    expect(tenport.requests()).toEqual([]);
  });

  test("without TENPORT_URL it is no-tenport before any request", async () => {
    env.TENPORT_URL = "";

    const added = await agentCommand(["add", "personal"]);

    expect(added.json.code).toBe("no-tenport");
    expect(tenport.requests()).toEqual([]);
  });
});

describe("agent login", () => {
  beforeEach(() => {
    tenport.agents.push(agentOf({ id: "a-1", name: "personal", default: true }));
    tenport.agents.push(agentOf({ id: "a-2", name: "work", default: false }));
  });

  test("puts the login file to the default agent and never prints it", async () => {
    const sent = await agentCommand(["login"]);

    expect(sent.exitCode).toBe(0);
    expect(puts()).toEqual([
      {
        method: "PUT",
        path: "/agents/login",
        query: "",
        authorization: `Bearer ${TENPORT_TOKEN}`,
        body: { value: LOGIN, agent_name: null },
      },
    ]);
    expect(tenport.requests().map((call) => call.method)).toEqual(["PUT"]);
    expect(sent.json).toEqual({ ok: true, agent: "a-1", changed: LOGIN_CHANGED });
    expect(sent.out + sent.err).not.toContain("SECRET-LOGIN");
  });

  test("a name is sent as agent_name", async () => {
    const sent = await agentCommand(["login", "work"]);

    expect(sent.exitCode).toBe(0);
    expect(puts().map((call) => call.body)).toEqual([{ value: LOGIN, agent_name: "work" }]);
    expect(sent.json.agent).toBe("a-2");
  });

  test("an unknown name is no-agent", async () => {
    const sent = await agentCommand(["login", "other"]);

    expect(sent.json.code).toBe("no-agent");
    expect(sent.json.error).toContain("tenbox agent add");
  });

  test("a user with no agent is no-agent", async () => {
    tenport.agents.length = 0;

    const sent = await agentCommand(["login"]);

    expect(sent.json.code).toBe("no-agent");
  });

  test("a login that Tenport refuses is not no-agent", async () => {
    tenport.answerNext(400, { code: "bad-request", detail: "the login is not a JSON object" });

    const sent = await agentCommand(["login"]);

    expect(sent.json.code).toBe("http");
  });

  test("without the login file it is no-login before any request", async () => {
    await files.remove(path.join(claudeDir, ".credentials.json"));

    const sent = await agentCommand(["login"]);

    expect(sent.json.code).toBe("no-login");
    expect(tenport.requests()).toEqual([]);
  });

  test("more than one name is a usage error", async () => {
    const sent = await agentCommand(["login", "personal", "work"]);

    expect(sent.exitCode).toBe(USAGE_EXIT);
  });
});
