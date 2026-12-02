import { TenboxError } from "./index.ts";

export function noLoginError(file: string): TenboxError {
  return new TenboxError(
    `no claude.ai login at ${file}; run /login in claude on this computer`,
    "no-login",
  );
}

export function noTenportError(): TenboxError {
  return new TenboxError("no Tenport; set TENPORT_URL and TENPORT_TOKEN", "no-tenport");
}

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
