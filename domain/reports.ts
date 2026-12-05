import { z } from "zod";
import { issueLines } from "./errors/index.ts";
import { badReportError } from "./errors/reports.ts";
import type { ProjectId, TaskId } from "./ids.ts";
import { jsons } from "./utils.ts";

export const REPORT_REPOSITORIES = ["tenbox", "tenyard"] as const;

export type ReportRepository = (typeof REPORT_REPOSITORIES)[number];

export const DEFAULT_REPORT_REPOSITORY: ReportRepository = "tenbox";

const TextSchema = z.string().regex(/\S/, "must not be empty");

const ReportDraftSchema = z.object({
  title: TextSchema,
  why: TextSchema,
  what: TextSchema,
  done: TextSchema,
  evidence: TextSchema,
  labels: z.array(TextSchema).default([]),
});

export type ReportDraft = z.infer<typeof ReportDraftSchema>;

export interface ReportOrigin {
  task: TaskId | null;
  project: ProjectId | null;
  tenbox_commit: string | null;
  from_agent: boolean;
}

export interface NewReport extends ReportDraft, ReportOrigin {
  repository: ReportRepository;
}

export const ReportSchema = z.object({ id: z.string(), state: z.string() });

export type Report = z.infer<typeof ReportSchema>;

export function parseReportDraftFlags(flags: unknown): ReportDraft {
  const parsed = ReportDraftSchema.safeParse(flags);
  if (!parsed.success) throw badReportError(issueLines(parsed.error));
  return parsed.data;
}

export function parseReportDraftJson(text: string): ReportDraft {
  const result = jsons.check(ReportDraftSchema, text);
  if (!result.ok) throw badReportError(result.issues);
  return result.value;
}
