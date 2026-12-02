import { z } from "zod";
import { ghError, isNoCommandError } from "../../domain/errors/tools.ts";
import { jsons } from "../../domain/utils.ts";
import { processes } from "./processes.ts";

export const GH_STATE = { open: "OPEN", closed: "CLOSED", merged: "MERGED" } as const;

export const gh = {
  findPr,
  isMergedAt,
  countParents,
};

const PrViewSchema = z.object({
  state: z.enum(GH_STATE),
  headRefOid: z.string(),
  mergeCommit: z.object({ oid: z.string() }).nullish(),
});
type PrView = z.infer<typeof PrViewSchema>;

function isMergedAt(pr: PrView, head: string): boolean {
  return pr.state === GH_STATE.merged && pr.headRefOid === head;
}

async function findPr(dir: string, branch: string): Promise<PrView | null> {
  const args = ["pr", "view", branch, "--json", "state,headRefOid,mergeCommit"];
  try {
    const result = await processes.run(["gh", ...args], { cwd: dir });
    if (result.exitCode !== 0) return null;
    const view = jsons.check(PrViewSchema, result.stdout);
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
