import os from "node:os";
import path from "node:path";
import type { HttpServer } from "./http.ts";

const DEFAULT_CARD_POLL_MS = 10_000;

interface Env {
  cwd: string;
  wtRoot: string;
  tenboxHome: string;
  tenboxRoot: string;
  claudeDir: string;
  claudeConfigFile: string;
  cardPollMs: number;
  debug: boolean;
  insideClaudeCode: boolean;
  tenport: HttpServer | null;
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
    cardPollMs: cardPollMsOf(process.env.TENBOX_CARD_POLL_MS),
    debug: process.env.TENBOX_DEBUG === "1",
    insideClaudeCode: Boolean(process.env.CLAUDECODE),
    tenport: tenportServer(),
  };
}

export function cardPollMsOf(raw: string | undefined): number {
  const pollMs = Number(raw);
  return Number.isFinite(pollMs) && pollMs > 0 ? pollMs : DEFAULT_CARD_POLL_MS;
}

function tenportServer(): HttpServer | null {
  const url = process.env.TENPORT_URL;
  const token = process.env.TENPORT_TOKEN;
  if (!url || !token) return null;
  return { url, token };
}
