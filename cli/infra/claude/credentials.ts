import path from "node:path";
import { env } from "../env.ts";

export const claudeCredentials = { file };

function file(): string {
  return path.join(env().claudeDir, ".credentials.json");
}
