import os from "node:os";
import path from "node:path";
import type { HttpServer } from "./http.ts";

export interface Env {
  cwd: string;
  wtRoot: string;
  tenboxHome: string;
  claudeDir: string;
  debug: boolean;
  tenport: HttpServer | null;
}

export function env(): Env {
  return {
    cwd: process.cwd(),
    wtRoot: process.env.TENBOX_WT_ROOT ?? path.join(os.homedir(), "wt"),
    tenboxHome: process.env.TENBOX_HOME ?? path.join(os.homedir(), ".tenbox"),
    claudeDir: process.env.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), ".claude"),
    debug: process.env.TENBOX_DEBUG === "1",
    tenport: tenportServer(),
  };
}

function tenportServer(): HttpServer | null {
  const url = process.env.TENPORT_URL;
  const token = process.env.TENPORT_TOKEN;
  if (!url || !token) return null;
  return { url, token };
}
