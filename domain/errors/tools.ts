import { TenboxError } from "./index.ts";

export function ghError(subcommand: string, reason: string): TenboxError {
  return new TenboxError(`gh ${subcommand} failed: ${reason}`, "gh");
}

export function ghNoPrError(branch: string): TenboxError {
  return new TenboxError(`no open PR for ${branch} after gh ran`, "gh");
}

export function claudeError(subcommand: string, reason: string): TenboxError {
  return new TenboxError(`claude ${subcommand} failed: ${reason}`, "claude");
}

export function noCommandError(command: string | undefined): TenboxError {
  return new TenboxError(`${command} not found in PATH`, "no-command");
}

export function noDirError(dir: string): TenboxError {
  return new TenboxError(`directory ${dir} does not exist`, "no-dir");
}

export function settingsError(file: string, reason: string): TenboxError {
  return new TenboxError(`${file}: ${reason}`, "settings");
}

/** A remote service answered wrongly; `code` is the service's error code. */
export function serviceError(
  service: string,
  code: string,
  message: string,
  details?: unknown,
): TenboxError {
  return new TenboxError(`${service}: ${message}`, code, details);
}

export function trackerError(message: string): TenboxError {
  return new TenboxError(message, "tracker");
}

/** The tracker has no lists or parent tasks for `tenbox task new --list` or `--parent`. */
export function trackerUnsupportedError(tracker: string): TenboxError {
  return new TenboxError(
    `${tracker} has no list or parent for a new task; run tenbox task new without --list and --parent`,
    "tracker-unsupported",
  );
}

export function trackerAuthError(message: string): TenboxError {
  return new TenboxError(message, "tracker-auth");
}

export function noTrackerError(id: string): TenboxError {
  return new TenboxError(
    `no tracker configured for ${id}; pass --title "..." or add tracker: to tenbox.yaml`,
    "no-tracker",
  );
}

export function noTrackerToWriteError(): TenboxError {
  return new TenboxError(
    "no tracker configured; add tracker: to tenbox.yaml, or use tenbox report for a Tenbox task",
    "no-tracker",
  );
}

export function noLoginError(file: string): TenboxError {
  return new TenboxError(
    `no claude.ai login at ${file}; run /login in claude on this computer`,
    "no-login",
  );
}

export function noTenportError(): TenboxError {
  return new TenboxError("no Tenport; set TENPORT_URL and TENPORT_TOKEN", "no-tenport");
}

/** No agent of the user in Tenport, or none with this name: a run needs one with a login. */
export function noAgentError(name: string | null): TenboxError {
  const which = name === null ? "no agent of yours" : `no agent named ${name}`;
  return new TenboxError(
    `${which} in Tenport; run tenbox agent add <name>, then tenbox agent login`,
    "no-agent",
  );
}

export function agentExistsError(name: string): TenboxError {
  return new TenboxError(`you have an agent named ${name} already`, "agent-exists");
}
