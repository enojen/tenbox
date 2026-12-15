import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { makeTempProject, type TempProject } from "../test/tempProject.ts";
import { files } from "./files.ts";
import { git } from "./git.ts";

let project: TempProject;

beforeEach(async () => {
  project = await makeTempProject({ "a.txt": "a\n" });
});

afterEach(async () => {
  await project.remove();
});

test("a broken .git/config throws a git error instead of returning null", async () => {
  await files.write(path.join(project.mainDir, ".git", "config"), "[broken");
  await expect(git.findTopLevel(project.mainDir)).rejects.toMatchObject({ code: "git" });
  await expect(git.findCommit(project.mainDir, "HEAD")).rejects.toMatchObject({ code: "git" });
});

test("outside a repository the finders answer null", async () => {
  const outside = await mkdtemp(path.join(os.tmpdir(), "tenbox-outside-"));
  try {
    const top = await git.findTopLevel(outside);
    expect(top).toBeNull();
    const commonDir = await git.findCommonDir(outside);
    expect(commonDir).toBeNull();
  } finally {
    await rm(outside, { recursive: true, force: true });
  }
});

test("a detached HEAD has no branch, an attached one has", async () => {
  const attached = await git.findBranch(project.mainDir);
  expect(attached).toBe("main");
  await git.run(["checkout", "-q", "--detach"], project.mainDir);
  const detached = await git.findBranch(project.mainDir);
  expect(detached).toBeNull();
});

test("a missing ref and an unborn HEAD are null", async () => {
  const exists = await git.refExists(project.mainDir, "nope");
  expect(exists).toBe(false);
  await git.run(["checkout", "-q", "--orphan", "other"], project.mainDir);
  const head = await git.findCommit(project.mainDir, "HEAD");
  expect(head).toBeNull();
});

test("getAuthor takes the author of the last commit when git has no identity", async () => {
  const saved = { ...process.env };
  const home = await mkdtemp(path.join(os.tmpdir(), "tenbox-noident-"));
  try {
    for (const name of [
      "GIT_AUTHOR_NAME",
      "GIT_AUTHOR_EMAIL",
      "GIT_COMMITTER_NAME",
      "GIT_COMMITTER_EMAIL",
    ])
      delete process.env[name];
    Object.assign(process.env, {
      HOME: home,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
    });
    await git.run(["config", "user.useConfigOnly", "true"], project.mainDir);

    const author = await git.getAuthor(project.mainDir);

    expect(author).toEqual({ name: "tenbox-test", email: "tenbox-test@example.com" });
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
    await rm(home, { recursive: true, force: true });
  }
});
