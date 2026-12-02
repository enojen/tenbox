#!/usr/bin/env bun
import type { ParseArgsOptionsConfig } from "node:util";
import { errorMessage, TenboxError } from "../domain/errors/index.ts";
import { HTTP_ERROR_CODE } from "../domain/errors/tools.ts";
import { isUsageError, usageError } from "../domain/errors/usage.ts";
import { durations } from "../domain/utils.ts";
import {
  type ArgSpec,
  flagValue,
  idArg,
  intValue,
  parseCommandArgs,
  stringListValue,
  stringValue,
  tierValue,
  type Values,
} from "./args.ts";
import { addAgent, writeAgentLogin } from "./commands/agent.ts";
import { attachTask } from "./commands/attach.ts";
import { runChecks } from "./commands/check.ts";
import { closeTask } from "./commands/close.ts";
import { commandHelp } from "./commands/help.ts";
import { openPr } from "./commands/pr.ts";
import { REPORT_REPOS, type ReportDraftInput, type ReportRepo, report } from "./commands/report.ts";
import type { Failure } from "./commands/results.ts";
import { startTask } from "./commands/start.ts";
import { env } from "./infra/env.ts";
import { httpFailureMessage } from "./infra/http.ts";
import { log } from "./infra/log.ts";
import { processes } from "./infra/processes.ts";

interface Command extends ArgSpec {
  run(positionals: string[], values: Values): Promise<unknown>;
}

const START_USAGE =
  'tenbox start <id> [--title "..."] [--base <branch>] [--no-setup] [--no-claude] [--force]';
const CHECK_USAGE = "tenbox check <id> [--tier fast|full] [--base <branch>] [--timeout 600]";
const CLOSE_USAGE = "tenbox close <id> [--force]";
const PR_USAGE = "tenbox pr <id> [--ready] [--force] [--wait]";
const ATTACH_USAGE = "tenbox attach <id>";
const AGENT_USAGE = "tenbox agent add <name> | tenbox agent login [<name>]";
const DRAFT_USAGE =
  "--title X --why X --what X --done X [--label L]... | --json '{ title, why, what, done, labels }'";
const REPORT_USAGE = `tenbox report ${DRAFT_USAGE} [--repo tenbox|tenyard]`;
const DRAFT_OPTIONS: ParseArgsOptionsConfig = {
  title: { type: "string" },
  why: { type: "string" },
  what: { type: "string" },
  done: { type: "string" },
  json: { type: "string" },
  label: { type: "string", multiple: true },
};
const DEFAULT_TIMEOUT_SECONDS = 600;
const SUCCESS_EXIT_CODE = 0;
const USAGE_EXIT_CODE = 2;
const FAILURE_EXIT_CODE = 1;
/** 128 + the signal number, as shells report it. */
const SIGINT_EXIT_CODE = 130;
const SIGTERM_EXIT_CODE = 143;
const STOP_SIGNALS = [
  ["SIGINT", SIGINT_EXIT_CODE],
  ["SIGTERM", SIGTERM_EXIT_CODE],
] as const;

const COMMANDS: Record<string, Command> = {
  start: {
    usage: START_USAGE,
    options: {
      title: { type: "string" },
      base: { type: "string" },
      setup: { type: "boolean", default: true },
      claude: { type: "boolean", default: true },
      force: { type: "boolean", default: false },
    },
    run: (positionals, values) =>
      startTask({
        id: idArg(positionals, START_USAGE),
        title: stringValue(values, "title"),
        base: stringValue(values, "base"),
        setup: flagValue(values, "setup"),
        claude: flagValue(values, "claude"),
        force: flagValue(values, "force"),
      }),
  },
  check: {
    usage: CHECK_USAGE,
    options: {
      tier: { type: "string" },
      timeout: { type: "string", default: String(DEFAULT_TIMEOUT_SECONDS) },
    },
    run: (positionals, values) =>
      runChecks({
        id: idArg(positionals, CHECK_USAGE),
        tier: tierValue(values),
        timeoutMs:
          (intValue(values, "timeout") ?? DEFAULT_TIMEOUT_SECONDS) * durations.MS_PER_SECOND,
      }),
  },
  close: {
    usage: CLOSE_USAGE,
    options: { force: { type: "boolean", default: false } },
    run: (positionals, values) =>
      closeTask({ id: idArg(positionals, CLOSE_USAGE), force: flagValue(values, "force") }),
  },
  pr: {
    usage: PR_USAGE,
    options: {
      ready: { type: "boolean", default: false },
      force: { type: "boolean", default: false },
      wait: { type: "boolean", default: false },
    },
    run: (positionals, values) =>
      openPr({
        id: idArg(positionals, PR_USAGE),
        ready: flagValue(values, "ready"),
        force: flagValue(values, "force"),
        wait: flagValue(values, "wait"),
      }),
  },
  attach: {
    usage: ATTACH_USAGE,
    options: {},
    run: (positionals) => attachTask(idArg(positionals, ATTACH_USAGE)),
  },
  agent: {
    usage: AGENT_USAGE,
    options: {},
    run: (positionals) => {
      const [action, ...names] = positionals;
      const [name] = names;
      if (action === "add" && names.length === 1 && name !== undefined) return addAgent(name);
      if (action === "login" && names.length <= 1) return writeAgentLogin(name ?? null);
      throw usageError(`usage: ${AGENT_USAGE}`);
    },
  },
  report: {
    usage: REPORT_USAGE,
    options: { ...DRAFT_OPTIONS, repo: { type: "string", default: "tenbox" } },
    run: (positionals, values) => {
      if (positionals.length !== 0) throw usageError(`usage: ${REPORT_USAGE}`);
      return report({ ...draftValues(values), repo: repoValue(values) });
    },
  },
};

async function main(argv: string[]): Promise<void> {
  const [name, ...rest] = argv;
  if (name === "help" && rest[0] !== undefined) {
    printCommandHelp(rest[0]);
    return;
  }
  if (!name || name === "help" || name === "--help") {
    printHelp();
    return;
  }
  const command = getCommand(name);
  const parsed = parseCommandArgs(command, rest);
  const result = await command.run(parsed.positionals, parsed.values);
  emit(result);
}

function getCommand(name: string): Command {
  const command = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined;
  if (command === undefined) throw usageError(`unknown command: ${name}`);
  return command;
}

function emit(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

function printHelp(): void {
  const usages = Object.entries(COMMANDS).map(([name, command]) => [name, command.usage]);
  for (const [, usage] of usages) process.stderr.write(`  ${usage}\n`);
  emit({ ok: true, commands: Object.fromEntries(usages) });
}

function printCommandHelp(name: string): void {
  const command = getCommand(name);
  const result = commandHelp({ name, usage: command.usage });
  process.stderr.write(`${result.help}\n`);
  emit(result);
}

function toFailure(e: unknown): Failure {
  const httpMessage = httpFailureMessage(e);
  if (httpMessage !== null) return { ok: false, error: httpMessage, code: HTTP_ERROR_CODE };
  if (!(e instanceof TenboxError)) return { ok: false, error: errorMessage(e), code: "internal" };
  const details = e.details !== undefined ? { details: e.details } : {};
  return { ok: false, error: e.message, code: e.code, ...details };
}

function reportFailure(e: unknown): number {
  const failure = toFailure(e);
  emit(failure);
  printStack(e);
  return isUsageError(e) ? USAGE_EXIT_CODE : FAILURE_EXIT_CODE;
}

/** Internal errors always show their stack; Tenbox's errors and HTTP failures only with TENBOX_DEBUG=1. */
function printStack(e: unknown): void {
  if (!(e instanceof Error)) return;
  const known = e instanceof TenboxError || httpFailureMessage(e) !== null;
  if (known && !env().debug) return;
  log(e.stack ?? e.message);
}

function draftValues(values: Values): ReportDraftInput {
  return {
    json: stringValue(values, "json"),
    title: stringValue(values, "title"),
    why: stringValue(values, "why"),
    what: stringValue(values, "what"),
    done: stringValue(values, "done"),
    labels: stringListValue(values, "label"),
  };
}

/** `--repo`: `tenbox` when missing. */
function repoValue(values: Values): ReportRepo {
  const value = stringValue(values, "repo") ?? "tenbox";
  const repo = REPORT_REPOS.find((candidate) => candidate === value);
  if (repo === undefined) throw usageError(`--repo must be ${REPORT_REPOS.join(" or ")}`);
  return repo;
}

function exitOnStop(): void {
  for (const [signal, code] of STOP_SIGNALS) {
    process.on(signal, () => {
      processes.stopAll();
      process.exit(code);
    });
  }
}

/** One command: its JSON on stdout and its exit code, without leaving, so tests run it in theirs. */
export async function runCli(argv: string[]): Promise<number> {
  try {
    await main(argv);
    return SUCCESS_EXIT_CODE;
  } catch (e) {
    return reportFailure(e);
  }
}

if (import.meta.main) {
  exitOnStop();
  const code = await runCli(process.argv.slice(2));
  if (code !== SUCCESS_EXIT_CODE) process.exit(code);
}
