import { z } from "zod";
import { ghError, isNoCommandError } from "../../domain/errors/tools.ts";
import { jsons } from "../../domain/utils.ts";
import { processes } from "./processes.ts";

export const GH_STATE = { open: "OPEN", closed: "CLOSED", merged: "MERGED" } as const;

export type GhPrState = (typeof GH_STATE)[keyof typeof GH_STATE];

/** The GitHub CLI commands Tenbox uses, run in the directory of the repository. */
export const gh = {
  findPr,
  isMergedAt,
  countParents,
};

/** The output of `gh pr view --json state,headRefOid,mergeCommit,createdAt,mergedAt`. */
const PrViewSchema = z.object({
  state: z.enum(GH_STATE),
  headRefOid: z.string(),
  mergeCommit: z.object({ oid: z.string() }).nullish(),
  createdAt: z.iso.datetime(),
  mergedAt: z.iso.datetime().nullish(),
});
type PrView = z.infer<typeof PrViewSchema>;

/** Merged at exactly this head: a commit after the PR head is not on GitHub. */
function isMergedAt(pr: PrView, head: string): boolean {
  return pr.state === GH_STATE.merged && pr.headRefOid === head;
}

/** `pr create`, `api --method`: enough to name the command in an error without its long arguments. */
const SUBCOMMAND_WORDS = 2;

interface GhOutput<T> {
  schema: z.ZodType<T>;
  /** The `gh` words for the error, such as `pr list`. */
  subcommand: string;
  stdout: string;
}

/** The `--json` output of a `gh` command; a `gh` error with the issues when it does not fit. */
function checkOutput<T>(output: GhOutput<T>): T {
  const result = jsons.check(output.schema, output.stdout);
  if (result.ok) return result.value;
  throw ghError(output.subcommand, `output does not fit: ${result.issues.join("; ")}`);
}

async function run(args: string[], cwd: string): Promise<string> {
  const result = await processes.run(["gh", ...args], { cwd });
  if (result.exitCode === 0) return result.stdout.trim();
  const reason = result.stderr.trim() || result.stdout.trim();
  throw ghError(args.slice(0, SUBCOMMAND_WORDS).join(" "), reason);
}

/** The PR of the branch, or null when there is none or `gh` cannot answer (missing, no login). */
async function findPr(dir: string, branch: string): Promise<PrView | null> {
  const args = ["pr", "view", branch, "--json", "state,headRefOid,mergeCommit,createdAt,mergedAt"];
  try {
    const result = await processes.run(["gh", ...args], { cwd: dir });
    if (result.exitCode !== 0) return null;
    return checkOutput({ schema: PrViewSchema, subcommand: "pr view", stdout: result.stdout });
  } catch (e) {
    if (isNoCommandError(e)) return null;
    throw e;
  }
}

/** How many parents the commit has: one for a squash or rebase merge, two for a merge commit. */
async function countParents(dir: string, sha: string): Promise<number> {
  const endpoint = `repos/{owner}/{repo}/commits/${sha}`;
  const out = await run(["api", endpoint, "--jq", ".parents | length"], dir);
  const parents = Number(out);
  if (!Number.isInteger(parents)) throw ghError("api", `not a parent count: ${out}`);
  return parents;
}
