import path from "node:path";
import { ghError } from "../../domain/errors/tools.ts";
import { processes } from "./processes.ts";

export const gh = {
  cloneRepo,
};

interface RepoClone {
  repo: string;
  dir: string;
}

async function cloneRepo(clone: RepoClone): Promise<void> {
  const args = ["repo", "clone", clone.repo, clone.dir, "--", "--quiet"];
  const result = await processes.run(["gh", ...args], { cwd: path.dirname(clone.dir) });
  if (result.exitCode !== 0) throw ghError("repo clone", result.stderr.trim() || result.stdout);
}
