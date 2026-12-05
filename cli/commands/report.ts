import path from "node:path";
import { type ProjectId, type TaskId, taskId } from "../../domain/ids.ts";
import {
  parseReportDraftFlags,
  parseReportDraftJson,
  type ReportDraft,
  type ReportOrigin,
  type ReportRepository,
} from "../../domain/reports.ts";
import { taskDirLink } from "../../domain/taskDirs.ts";
import { projects } from "../application/projects.ts";
import { env } from "../infra/env.ts";
import { files } from "../infra/files.ts";
import { git } from "../infra/git.ts";
import { log } from "../infra/log.ts";
import { tenport } from "../infra/tenport.ts";
import type { ReportResult } from "./results.ts";

export interface ReportDraftInput {
  json: string | undefined;
  title: string | undefined;
  why: string | undefined;
  what: string | undefined;
  done: string | undefined;
  evidence: string | undefined;
  labels: string[];
}

export interface ReportInput extends ReportDraftInput {
  repository: ReportRepository;
}

export async function fileReport(input: ReportInput): Promise<ReportResult> {
  const draft = draftOf(input);
  const origin = await findOrigin();
  const report = await tenport.fileReport({ ...draft, ...origin, repository: input.repository });
  log(`report ${report.id} waits in Tenport for a person to open it as an issue or dismiss it`);
  return { ok: true, report: report.id, state: report.state };
}

function draftOf(input: ReportDraftInput): ReportDraft {
  if (input.json !== undefined) return parseReportDraftJson(input.json);
  const { title, why, what, done, evidence, labels } = input;
  return parseReportDraftFlags({ title, why, what, done, evidence, labels });
}

async function findOrigin(): Promise<ReportOrigin> {
  const { cwd, tenboxRoot, insideClaudeCode } = env();
  const checkout = await git.findTopLevel(cwd);
  const task = await findTaskId(checkout);
  const project = await findProjectId(checkout);
  const tenboxCommit = await git.findCommit(tenboxRoot, "HEAD");
  return { task, project, tenbox_commit: tenboxCommit, from_agent: insideClaudeCode };
}

async function findTaskId(checkout: string | null): Promise<TaskId | null> {
  if (checkout === null) return null;
  const isTaskWorktree = await files.isDir(taskDirLink(checkout));
  return isTaskWorktree ? taskId(path.basename(checkout)) : null;
}

async function findProjectId(checkout: string | null): Promise<ProjectId | null> {
  if (checkout === null) return null;
  const { manifest } = await projects.get(checkout);
  return manifest.id ?? null;
}
