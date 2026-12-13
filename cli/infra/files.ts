import {
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readlink,
  realpath,
  rename,
  rm,
  stat,
  symlink,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { hasErrorCode } from "./nodeErrors.ts";

const JSON_INDENT = 2;
const MISSING_CODES = ["ENOENT", "ENOTDIR"];

export const files = {
  isDir,
  read,
  write,
  writeJson,
  mkdir: makeDir,
  makeTempDir,
  remove,
  list,
  realPath,
  symlink: makeSymlink,
  readLink,
  matchGlobs,
};

function isMissing(e: unknown): boolean {
  return hasErrorCode(e, MISSING_CODES);
}

async function isDir(p: string): Promise<boolean> {
  try {
    const info = await stat(p);
    return info.isDirectory();
  } catch (e) {
    if (isMissing(e)) return false;
    throw e;
  }
}

async function read(p: string): Promise<string | null> {
  const file = Bun.file(p);
  const exists = await file.exists();
  return exists ? file.text() : null;
}

async function write(p: string, text: string): Promise<void> {
  await mkdir(path.dirname(p), { recursive: true });
  const tmp = `${p}.${process.pid}.tmp`;
  await Bun.write(tmp, text);
  await rename(tmp, p);
}

async function writeJson(p: string, value: unknown): Promise<void> {
  await write(p, `${JSON.stringify(value, null, JSON_INDENT)}\n`);
}

async function makeDir(p: string): Promise<void> {
  await mkdir(p, { recursive: true });
}

async function remove(p: string): Promise<void> {
  await rm(p, { recursive: true, force: true });
}

async function list(p: string): Promise<string[]> {
  try {
    return await readdir(p);
  } catch (e) {
    if (isMissing(e)) return [];
    throw e;
  }
}

async function realPath(p: string): Promise<string> {
  return await realpath(p);
}

async function makeSymlink(source: string, link: string): Promise<void> {
  await symlink(source, link);
}

async function readLink(p: string): Promise<string | null> {
  try {
    const info = await lstat(p);
    if (!info.isSymbolicLink()) return null;
    return await readlink(p);
  } catch (e) {
    if (isMissing(e)) return null;
    throw e;
  }
}

async function makeTempDir(prefix: string): Promise<string> {
  return await mkdtemp(path.join(os.tmpdir(), prefix));
}

interface GlobMatch {
  names: string[];
  globs: string[];
}

function matchGlobs(input: GlobMatch): string[] {
  const matchers = input.globs.map((glob) => new Bun.Glob(glob));
  return input.names.filter((name) => matchers.some((matcher) => matcher.match(name)));
}
