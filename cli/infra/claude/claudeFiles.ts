import type { z } from "zod";
import { jsons } from "../../../domain/utils.ts";
import { files } from "../files.ts";
import { log } from "../log.ts";

export const claudeFiles = { find };

async function find<T>(schema: z.ZodType<T>, file: string): Promise<T | null> {
  const text = await files.read(file);
  if (text === null) return null;
  const checked = jsons.check(schema, text);
  if (checked.ok) return checked.value;
  log(`warning: ${file}: ${checked.issues.join("; ")}`);
  return null;
}
