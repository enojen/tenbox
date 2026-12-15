import os from "node:os";
import path from "node:path";
import type { HttpServer } from "./http.ts";

interface Env {
  cwd: string;
  wtRoot: string;
  tenboxHome: string;
  tenboxRoot: string;
  claudeDir: string;
  claudeConfigFile: string;
  debug: boolean;
  insideClaudeCode: boolean;
  tryRuntime: TryRuntime | null;
  tryClone: string;
  tenport: HttpServer | null;
}

interface TryRuntime {
  address: string;
  sidecar: string;
}

export function env(): Env {
  const claudeConfigDir = process.env.CLAUDE_CONFIG_DIR;
  return {
    cwd: process.cwd(),
    wtRoot: process.env.TENBOX_WT_ROOT ?? path.join(os.homedir(), "wt"),
    tenboxHome: process.env.TENBOX_HOME ?? path.join(os.homedir(), ".tenbox"),
    tenboxRoot: path.resolve(import.meta.dir, "..", ".."),
    claudeDir: claudeConfigDir ?? path.join(os.homedir(), ".claude"),
    claudeConfigFile: path.join(claudeConfigDir ?? os.homedir(), ".claude.json"),
    debug: process.env.TENBOX_DEBUG === "1",
    insideClaudeCode: Boolean(process.env.CLAUDECODE),
    tryRuntime: tryRuntime(),
    tryClone: path.join(process.env.HOME ?? os.homedir(), "repo"),
    tenport: tenportServer(),
  };
}

function tenportServer(): HttpServer | null {
  const url = process.env.TENPORT_URL;
  const token = process.env.TENPORT_TOKEN;
  if (!url || !token) return null;
  return { url, token };
}

function tryRuntime(): TryRuntime | null {
  const address = process.env.TENBOX_ADDRESS;
  const sidecar = process.env.TENBOX_SIDECAR;
  if (!address || !sidecar) return null;
  return { address, sidecar };
}
