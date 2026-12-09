import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { files } from "../infra/files.ts";
import { git } from "../infra/git.ts";
import { type FakeTenport, startFakeTenport } from "./tenport.ts";

export type ProjectFiles = Record<string, string>;

export interface TempProject {
  root: string;
  wtRoot: string;
  mainDir: string;
  tenboxHome: string;
  tenport: FakeTenport;
  addOrigin(): Promise<string>;
  remove(): Promise<void>;
}

const PROJECT = "demo";
const MANIFEST = "tenbox.yaml";
const PROJECT_ID = "k7f3qa";
const MAIN_BRANCH = "main";
const GIT_AUTHOR = "tenbox-test";
const GIT_EMAIL = "tenbox-test@example.com";

export async function makeTempProject(projectFiles: ProjectFiles): Promise<TempProject> {
  const root = await mkdtemp(path.join(os.tmpdir(), "tenbox-test-"));
  const wtRoot = path.join(root, "wt");
  const mainDir = path.join(wtRoot, PROJECT, MAIN_BRANCH);
  const tenboxHome = path.join(root, "tenbox-home");
  const tenport = startFakeTenport();
  const restoreEnv = setEnv(testEnv({ root, wtRoot, tenboxHome }));
  tenport.use();
  await initRepo(mainDir, projectFiles);
  return {
    root,
    wtRoot,
    mainDir,
    tenboxHome,
    tenport,
    addOrigin: () => addOrigin(root, mainDir),
    remove: async () => {
      tenport.stop();
      restoreEnv();
      await rm(root, { recursive: true, force: true });
    },
  };
}

interface TempPaths {
  root: string;
  wtRoot: string;
  tenboxHome: string;
}

type EnvValues = Record<string, string | undefined>;

function testEnv(paths: TempPaths): EnvValues {
  const { root, wtRoot, tenboxHome } = paths;
  return {
    TENBOX_WT_ROOT: wtRoot,
    TENBOX_HOME: tenboxHome,
    CLAUDE_CONFIG_DIR: path.join(root, "claude"),
    TENPORT_URL: undefined,
    TENPORT_TOKEN: undefined,
    GIT_AUTHOR_NAME: GIT_AUTHOR,
    GIT_AUTHOR_EMAIL: GIT_EMAIL,
    GIT_COMMITTER_NAME: GIT_AUTHOR,
    GIT_COMMITTER_EMAIL: GIT_EMAIL,
  };
}

function setEnv(values: EnvValues): () => void {
  const previous = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  applyEnv(values);
  return () => applyEnv(previous);
}

function applyEnv(values: EnvValues): void {
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

function withProjectId(text: string): string {
  if (/^id:/m.test(text) || text.trimStart().startsWith("{")) return text;
  const separator = text === "" || text.endsWith("\n") ? "" : "\n";
  return `${text}${separator}id: ${PROJECT_ID}\n`;
}

async function initRepo(mainDir: string, projectFiles: ProjectFiles): Promise<void> {
  await files.mkdir(mainDir);
  for (const [name, text] of Object.entries(projectFiles)) {
    await files.write(path.join(mainDir, name), name === MANIFEST ? withProjectId(text) : text);
  }
  await git.run(["init", "-q", "-b", MAIN_BRANCH], mainDir);
  await git.run(["add", "-A"], mainDir);
  await git.run(["commit", "-q", "--allow-empty", "-m", "init"], mainDir);
}

async function addOrigin(root: string, mainDir: string): Promise<string> {
  const origin = path.join(root, "origin.git");
  await git.run(["init", "-q", "--bare", "-b", MAIN_BRANCH, origin], root);
  await git.run(["remote", "add", "origin", origin], mainDir);
  await git.run(["push", "-q", "origin", MAIN_BRANCH], mainDir);
  return origin;
}
