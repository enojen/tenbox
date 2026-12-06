import os from "node:os";
import path from "node:path";
import type { HttpServer } from "./http.ts";

const DEFAULT_CARD_POLL_MS = 10_000;
const DEFAULT_SESSION_WAIT_MS = 120_000;

interface Env {
  cwd: string;
  wtRoot: string;
  tenboxHome: string;
  tenboxRoot: string;
  claudeDir: string;
  cardPollMs: number;
  sessionWaitMs: number;
  debug: boolean;
  insideClaudeCode: boolean;
  tenport: HttpServer | null;
}

export function env(): Env {
  return {
    cwd: process.cwd(),
    wtRoot: process.env.TENBOX_WT_ROOT ?? path.join(os.homedir(), "wt"),
    tenboxHome: process.env.TENBOX_HOME ?? path.join(os.homedir(), ".tenbox"),
    tenboxRoot: path.resolve(import.meta.dir, "..", ".."),
    claudeDir: process.env.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), ".claude"),
    cardPollMs: cardPollMsOf(process.env.TENBOX_CARD_POLL_MS),
    sessionWaitMs: positiveMsOf(process.env.TENBOX_SESSION_WAIT_MS, DEFAULT_SESSION_WAIT_MS),
    debug: process.env.TENBOX_DEBUG === "1",
    insideClaudeCode: Boolean(process.env.CLAUDECODE),
    tenport: tenportServer(),
  };
}

export function cardPollMsOf(raw: string | undefined): number {
  return positiveMsOf(raw, DEFAULT_CARD_POLL_MS);
}

function positiveMsOf(raw: string | undefined, fallback: number): number {
  const ms = Number(raw);
  return Number.isFinite(ms) && ms > 0 ? ms : fallback;
}

function tenportServer(): HttpServer | null {
  const url = process.env.TENPORT_URL;
  const token = process.env.TENPORT_TOKEN;
  if (!url || !token) return null;
  return { url, token };
}
