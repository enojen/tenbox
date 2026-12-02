import { expect, test } from "bun:test";
import { type Agent, pickAgent } from "./agents.ts";

const agent = (name: string, isDefault: boolean): Agent => ({
  id: `id-${name}`,
  kind: "claude-code",
  name,
  default: isDefault,
  login: null,
});

const all = [agent("work", false), agent("home", true)];

test("an agent is picked by its name, else the default one", () => {
  expect([pickAgent(all, "work").name, pickAgent(all, null).name]).toEqual(["work", "home"]);
});

test("no agent with that name is no-agent", () => {
  expect(() => pickAgent(all, "other")).toThrow(expect.objectContaining({ code: "no-agent" }));
});
