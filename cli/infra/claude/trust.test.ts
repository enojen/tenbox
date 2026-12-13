import { afterEach, beforeEach, expect, test } from "bun:test";
import path from "node:path";
import { readJsonFile } from "../../test/helpers.ts";
import { env } from "../env.ts";
import { files } from "../files.ts";
import { claudeTrust } from "./trust.ts";

let root = "";
let configFile = "";
let previous: string | undefined;

beforeEach(async () => {
  root = await files.makeTempDir("tenbox-trust-");
  previous = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = path.join(root, "claude");
  configFile = path.join(root, "claude", ".claude.json");
});

afterEach(async () => {
  if (previous === undefined) delete process.env.CLAUDE_CONFIG_DIR;
  else process.env.CLAUDE_CONFIG_DIR = previous;
  await files.remove(root);
});

const readConfig = () => readJsonFile(configFile);

test("add makes the config file with the one key when it is missing", async () => {
  await claudeTrust.add("/wt/p/1");
  const config = await readConfig();
  expect(config).toEqual({
    projects: { "/wt/p/1": { hasTrustDialogAccepted: true } },
  });
});

test("add keeps every other key of the file and of the project", async () => {
  await files.writeJson(configFile, {
    theme: "dark",
    projects: {
      "/other": { hasTrustDialogAccepted: true },
      "/wt/p/1": { allowedTools: ["Bash"], hasTrustDialogAccepted: false },
    },
  });
  await claudeTrust.add("/wt/p/1");
  const config = await readConfig();
  expect(config).toEqual({
    theme: "dark",
    projects: {
      "/other": { hasTrustDialogAccepted: true },
      "/wt/p/1": { allowedTools: ["Bash"], hasTrustDialogAccepted: true },
    },
  });
});

test("add twice gives the same file", async () => {
  await claudeTrust.add("/wt/p/1");
  const once = await files.read(configFile);
  await claudeTrust.add("/wt/p/1");
  const twice = await files.read(configFile);
  expect(twice).toBe(once);
});

test("remove deletes the project of the folder and keeps the rest", async () => {
  await files.writeJson(configFile, {
    theme: "dark",
    projects: { "/other": { hasTrustDialogAccepted: true }, "/wt/p/1": {} },
  });
  await claudeTrust.remove("/wt/p/1");
  const config = await readConfig();
  expect(config).toEqual({
    theme: "dark",
    projects: { "/other": { hasTrustDialogAccepted: true } },
  });
});

test("remove makes no file when the config file is missing", async () => {
  await claudeTrust.remove("/wt/p/1");
  const text = await files.read(configFile);
  expect(text).toBeNull();
});

test("without CLAUDE_CONFIG_DIR the file is .claude.json in the home directory", () => {
  delete process.env.CLAUDE_CONFIG_DIR;
  expect(env().claudeConfigFile).toBe(path.join(process.env.HOME ?? "", ".claude.json"));
});
