import { z } from "zod";
import { issueLines } from "./errors/index.ts";
import { manifestError } from "./errors/manifest.ts";
import { isProjectId, isSafeName, projectId, type TaskId } from "./ids.ts";
import { objects } from "./utils.ts";

/** The trackers Tenbox has an adapter for; `none` is no tracker. */
export const TRACKER_KIND = {
  none: "none",
  linear: "linear",
  clickup: "clickup",
  github: "github",
} as const;

export const TrackerKindSchema = z.enum(TRACKER_KIND);

/** The tracker's own names for the statuses Tenbox sets; a tracker's list may differ. */
const StatusNamesSchema = z.object({
  queued: z.string().min(1).optional(),
  in_progress: z.string().min(1).optional(),
  review: z.string().min(1).optional(),
  done: z.string().min(1).optional(),
});

const TrackerConfigSchema = z.object({
  kind: TrackerKindSchema.default(TRACKER_KIND.none),
  api_key: z.string().optional(),
  statuses: StatusNamesSchema.optional(),
  /** Linear: the key of the team `tenbox task new` writes to, such as `TEN`. */
  team: z.string().min(1).optional(),
  /** ClickUp: the id of the list `tenbox task new` writes to. */
  list: z.string().min(1).optional(),
});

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

/** `{id}` is replaced with the task id. */
export const NamesSchema = z
  .object({
    branch: nameTemplate()
      .refine(usesNone(GIT_REF_FORBIDDEN), { message: "contains characters git does not allow" })
      .default("feat/{id}"),
    session: nameTemplate().default("tenbox-{id}"),
  })
  .strict();

function compiles(pattern: string): boolean {
  try {
    new RegExp(pattern);
    return true;
  } catch {
    return false;
  }
}

const CheckCommandsSchema = z.record(z.string(), z.string().min(1));

/** `fast` is the quick loop of the worker agent, `full` runs once before the PR. */
export const CHECK_TIER = { fast: "fast", full: "full" } as const;

export const CHECK_TIERS = Object.values(CHECK_TIER);

function isTiered(value: Record<string, unknown>): boolean {
  return CHECK_TIERS.some((tier) => objects.isRecord(value[tier]));
}

/** The flat form `{ name: cmd }` is the `fast` tier. */
function toTiers(value: unknown): unknown {
  if (!objects.isRecord(value) || isTiered(value)) return value;
  return { fast: value };
}

function namesInBothTiers(checks: { fast: Record<string, string>; full: Record<string, string> }) {
  return Object.keys(checks.fast).filter((name) => name in checks.full);
}

/** A check name is in one tier only. */
const ChecksSchema = z.preprocess(
  toTiers,
  z
    .object({
      fast: CheckCommandsSchema.default({}),
      full: CheckCommandsSchema.default({}),
    })
    .strict()
    .superRefine((checks, ctx) => {
      for (const name of namesInBothTiers(checks)) {
        ctx.addIssue({ code: "custom", message: `check "${name}" is in both tiers`, path: [name] });
      }
    }),
);

/** `tenbox.yaml`, phase 1 subset. Keys of later phases are dropped until `tenbox validate`. */
const ManifestSchema = z.object({
  id: z
    .string()
    .refine(isProjectId, { message: "6 characters, a-z and 0-9" })
    .transform(projectId)
    .optional(),
  // Becomes a directory under the worktree root: `../x` would escape it.
  project: z.string().refine(isSafeName, { message: "letters, digits, _ and - only" }).optional(),
  setup: z.string().min(1).optional(),
  /** The branch tasks start from and merge into. */
  base: z.string().min(1).default("main"),
  failure_pattern: z
    .string()
    .min(1)
    .refine(compiles, { message: "not a valid regular expression" })
    .optional(),
  /** The `--model` of the task's `claude` session. */
  model: z.string().min(1).default("sonnet"),
  checks: ChecksSchema.default({ fast: {}, full: {} }),
  tracker: TrackerConfigSchema.prefault({}),
  names: NamesSchema.prefault({}),
  /** The project file of the `tenbox-babysitter` skill; only the skill reads it. */
  babysitter: z.string().min(1).default("tenbox-babysitter.md"),
});

export type CheckTier = (typeof CHECK_TIER)[keyof typeof CHECK_TIER];
export type Manifest = z.infer<typeof ManifestSchema>;
export type TrackerKind = (typeof TRACKER_KIND)[keyof typeof TRACKER_KIND];
export type StatusNames = z.infer<typeof StatusNamesSchema>;
export type TrackerConfig = z.infer<typeof TrackerConfigSchema>;
export type Names = z.infer<typeof NamesSchema>;

export interface ManifestLayer {
  file: string;
  value: unknown;
}

/** The one key whose assignment sets an object's prototype instead of a property. */
const PROTO_KEY = "__proto__";

/** Merge b over a: objects key by key, arrays and scalars replaced; `__proto__` is skipped. */
export function deepMerge(
  a: Record<string, unknown>,
  b: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...a };
  for (const [k, v] of Object.entries(b)) {
    if (k === PROTO_KEY) continue;
    const prev = out[k];
    out[k] = objects.isRecord(prev) && objects.isRecord(v) ? deepMerge(prev, v) : v;
  }
  return out;
}

/** A layer in the long form of `checks:`, so a short and a long layer merge. */
function withLongForms(value: Record<string, unknown>): Record<string, unknown> {
  const out = { ...value };
  if ("checks" in value) out.checks = toTiers(value.checks);
  return out;
}

/** Layers in order, later ones win, then one validation pass. */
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
    const where = layers.map((l) => l.file).join(", ") || "manifest";
    const issues = issueLines(parsed.error);
    throw manifestError(`${where}: ${issues.join("; ")}`, issues);
  }
  return parsed.data;
}
