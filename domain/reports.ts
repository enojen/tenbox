import { z } from "zod";
import { badReportError } from "./errors/reports.ts";
import type { ProjectId, TaskId } from "./ids.ts";
import { jsons, objects } from "./utils.ts";

export const REPORT_REPOSITORIES = ["tenbox", "tenyard"] as const;

export type ReportRepository = (typeof REPORT_REPOSITORIES)[number];

export const DEFAULT_REPORT_REPOSITORY: ReportRepository = "tenbox";

export type ReportDraft = Record<string, unknown>;

export interface ReportOrigin {
  task: TaskId | null;
  project: ProjectId | null;
  tenbox_sha: string | null;
  from_agent: boolean;
}

export interface NewReport extends ReportDraft, ReportOrigin {
  repository: ReportRepository;
}

export const ReportSchema = z.object({ id: z.string(), state: z.string() });

export type Report = z.infer<typeof ReportSchema>;

export function readReportDraft(text: string): ReportDraft {
  const draft = jsons.parse(text);
  if (!objects.isRecord(draft)) throw badReportError(["--json is not a JSON object"]);
  return draft;
}
