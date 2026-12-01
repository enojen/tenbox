import path from "node:path";
import type { ProjectId } from "./ids.ts";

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

export function projectDir(tenboxHome: string, id: ProjectId): string {
  return path.join(tenboxHome, id);
}

export function projectFile(dir: string): string {
  return path.join(dir, "project.json");
}
