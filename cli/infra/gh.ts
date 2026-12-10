import path from "node:path";
import { z } from "zod";
import { ghError, isNoCommandError } from "../../domain/errors/tools.ts";
import { jsons } from "../../domain/utils.ts";
import { processes } from "./processes.ts";

export const GH_STATE = { open: "OPEN", closed: "CLOSED", merged: "MERGED" } as const;

export const gh = {
  findPullRequest,
  isMergedAt,
  countParents,
  cloneRepo,
};

const PullRequestViewSchema = z.object({
  state: z.enum(GH_STATE),
  headRefOid: z.string(),
  mergeCommit: z.object({ oid: z.string() }).nullish(),
});
export type PullRequestView = z.infer<typeof PullRequestViewSchema>;

function isMergedAt(pullRequest: PullRequestView, head: string): boolean {
  return pullRequest.state === GH_STATE.merged && pullRequest.headRefOid === head;
}

async function findPullRequest(dir: string, branch: string): Promise<PullRequestView | null> {
  const args = ["pr", "view", branch, "--json", "state,headRefOid,mergeCommit"];
  try {
    const result = await processes.run(["gh", ...args], { cwd: dir });
    if (result.exitCode !== 0) return null;
    const view = jsons.check(PullRequestViewSchema, result.stdout);
    if (view.ok) return view.value;
    throw ghError("pr view", `output does not fit: ${view.issues.join("; ")}`);
  } catch (e) {
    if (isNoCommandError(e)) return null;
    throw e;
  }
}

async function countParents(dir: string, sha: string): Promise<number> {
  const args = ["api", `repos/{owner}/{repo}/commits/${sha}`, "--jq", ".parents | length"];
  const result = await processes.run(["gh", ...args], { cwd: dir });
  const out = result.stdout.trim();
  if (result.exitCode !== 0) throw ghError("api", result.stderr.trim() || out);
  const parents = Number(out);
  if (!Number.isInteger(parents)) throw ghError("api", `not a parent count: ${out}`);
  return parents;
}

interface RepoClone {
  repo: string;
  dir: string;
}

async function cloneRepo(clone: RepoClone): Promise<void> {
  const args = ["repo", "clone", clone.repo, clone.dir, "--", "--quiet"];
  const result = await processes.run(["gh", ...args], { cwd: path.dirname(clone.dir) });
  if (result.exitCode !== 0) throw ghError("repo clone", result.stderr.trim() || result.stdout);
}
