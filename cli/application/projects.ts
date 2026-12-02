import path from "node:path";
import { noRepoError } from "../../domain/errors/git.ts";
import type { Manifest } from "../../domain/manifests.ts";
import { type Project, projectName } from "../../domain/projects.ts";
import { git } from "../infra/git.ts";
import { manifests } from "./manifests.ts";

/** Projects on disk, found from any checkout in them. */
export const projects = { get };

interface ProjectAndManifest {
  project: Project;
  /** The main checkout's manifest, without task layers. */
  manifest: Manifest;
}

/** The project that contains `cwd`, from the shared `.git` directory. */
async function get(cwd: string): Promise<ProjectAndManifest> {
  const commonDir = await git.findCommonDir(cwd);
  if (commonDir === null) {
    throw noRepoError(cwd);
  }
  const mainDir = path.dirname(commonDir);
  const manifest = await manifests.get(mainDir);
  const project = { name: projectName(mainDir, manifest.project), mainDir, commonDir };
  return { project, manifest };
}
