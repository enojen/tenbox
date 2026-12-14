import { z } from "zod";
import { CHECK_TIERS } from "./checks.ts";
import { issueLines } from "./errors/index.ts";
import { manifestError } from "./errors/manifests.ts";
import { isProjectId, isSafeName, projectId, type TaskId } from "./ids.ts";
import { objects } from "./utils.ts";

const ID_PLACEHOLDER = "{id}";
const GIT_REF_FORBIDDEN = [" ", "\t", "~", "^", ":", "?", "*", "[", "\\", ".."];

function hasOnePlaceholder(template: string): boolean {
  return template.split(ID_PLACEHOLDER).length === 2;
}

export function fillNameTemplate(template: string, id: TaskId): string {
  return template.replace(ID_PLACEHOLDER, id);
}

function usesNone(forbidden: string[]): (template: string) => boolean {
  return (template) => !forbidden.some((piece) => template.includes(piece));
}

function nameTemplate() {
  return z
    .string()
    .min(1)
    .refine(hasOnePlaceholder, { message: `must contain ${ID_PLACEHOLDER} exactly once` });
}

const NamesSchema = z
  .object({
    branch: nameTemplate()
      .refine(usesNone(GIT_REF_FORBIDDEN), { message: "contains characters git does not allow" })
      .default("feat/{id}"),
    session: nameTemplate().default("tenbox-{id}"),
  })
  .strict();

const CheckCommandsSchema = z.record(z.string(), z.string().min(1));

function isTiered(value: Record<string, unknown>): boolean {
  return CHECK_TIERS.some((tier) => objects.isRecord(value[tier]));
}

function toTiers(value: unknown): unknown {
  if (!objects.isRecord(value) || isTiered(value)) return value;
  return { fast: value };
}

function namesInBothTiers(checks: { fast: Record<string, string>; full: Record<string, string> }) {
  return Object.keys(checks.fast).filter((name) => name in checks.full);
}

const ChecksSchema = z
  .object({
    fast: CheckCommandsSchema.default({}),
    full: CheckCommandsSchema.default({}),
  })
  .strict()
  .superRefine((checks, ctx) => {
    for (const name of namesInBothTiers(checks)) {
      ctx.addIssue({ code: "custom", message: `check "${name}" is in both tiers`, path: [name] });
    }
  });

const TryDatabaseSchema = z
  .object({ service: z.string().min(1), path: z.string().startsWith("/") })
  .strict();

const TrySchema = z
  .object({
    database: TryDatabaseSchema.optional(),
    service: z.string().min(1).optional(),
    runtime: z.literal("none").optional(),
    code: z.array(z.string().min(1)).optional(),
  })
  .strict();

export type TryDatabase = z.infer<typeof TryDatabaseSchema>;

const ManifestSchema = z.object({
  id: z
    .string()
    .refine(isProjectId, { message: "6 characters, a-z and 0-9" })
    .transform(projectId)
    .optional(),
  project: z
    .string()
    .refine(isSafeName, {
      message: "letters, digits, _ and - only: it becomes a directory under the worktree root",
    })
    .optional(),
  setup: z.string().min(1).optional(),
  base: z.string().min(1).default("main"),
  model: z.string().min(1).default("sonnet"),
  checks: ChecksSchema.default({ fast: {}, full: {} }),
  names: NamesSchema.prefault({}),
  try: TrySchema.optional(),
});

export type Manifest = z.infer<typeof ManifestSchema>;
export type Names = z.infer<typeof NamesSchema>;

export function hasFullChecks(manifest: Manifest): boolean {
  return Object.keys(manifest.checks.full).length > 0;
}

export function hasTryRuntime(manifest: Manifest): boolean {
  return manifest.try?.runtime !== "none";
}

export interface ManifestLayer {
  file: string;
  value: unknown;
}

const PROTO_KEY = "__proto__";

function deepMerge(
  base: Record<string, unknown>,
  later: Record<string, unknown>,
): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...base };
  for (const [key, laterValue] of Object.entries(later)) {
    if (key === PROTO_KEY) continue;
    const baseValue = merged[key];
    merged[key] =
      objects.isRecord(baseValue) && objects.isRecord(laterValue)
        ? deepMerge(baseValue, laterValue)
        : laterValue;
  }
  return merged;
}

function withLongForms(value: Record<string, unknown>): Record<string, unknown> {
  const out = { ...value };
  if ("checks" in value) out.checks = toTiers(value.checks);
  return out;
}

export function listUnknownKeys(layer: ManifestLayer): string[] {
  if (!objects.isRecord(layer.value)) return [];
  return Object.keys(layer.value).filter((key) => !(key in ManifestSchema.shape));
}

export function mergeManifest(layers: ManifestLayer[]): Manifest {
  let merged: Record<string, unknown> = {};
  for (const layer of layers) {
    if (layer.value === null || layer.value === undefined) continue;
    if (!objects.isRecord(layer.value))
      throw manifestError(`${layer.file}: expected a YAML mapping at the top`);
    merged = deepMerge(merged, withLongForms(layer.value));
  }
  const parsed = ManifestSchema.safeParse(merged);
  if (!parsed.success) {
    const where = layers.map((layer) => layer.file).join(", ") || "manifest";
    const issues = issueLines(parsed.error);
    throw manifestError(`${where}: ${issues.join("; ")}`, issues);
  }
  return parsed.data;
}
