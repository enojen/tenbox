import path from "node:path";
import { z } from "zod";
import { noProjectError } from "./errors/lanes.ts";
import { type ProjectId, projectId } from "./ids.ts";

const MAIN_CHECKOUT_DIR = "main";

export interface Project {
  name: string;
  mainDir: string;
  commonDir: string;
}

export function projectName(mainDir: string, manifestProject: string | undefined): string {
  if (manifestProject) return manifestProject;
  const base = path.basename(mainDir);
  return base === MAIN_CHECKOUT_DIR ? path.basename(path.dirname(mainDir)) : base;
}

export function projectHome(tenboxHome: string, id: ProjectId): string {
  return path.join(tenboxHome, id);
}

export const TenportProjectSchema = z.looseObject({
  id: z.string(),
  organization: z.string(),
  name: z.string(),
  repo: z.string(),
});

export type TenportProject = z.infer<typeof TenportProjectSchema>;

export interface ProjectSearch {
  projects: TenportProject[];
  organization: string;
  name: string;
}

export function projectIdOfName(search: ProjectSearch): ProjectId {
  const { projects, organization, name } = search;
  const found = projects.find((one) => one.organization === organization && one.name === name);
  if (found === undefined) throw noProjectError(name);
  return projectId(found.id);
}
