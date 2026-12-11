import { TenboxError } from "./index.ts";

export function noTenportError(): TenboxError {
  return new TenboxError("no Tenport; set TENPORT_URL and TENPORT_TOKEN", "no-tenport");
}

export function noGateError(head: string): TenboxError {
  return new TenboxError(`no gate.passed at HEAD ${head}; run tenbox done first`, "no-gate");
}

export interface GateRefusal {
  detail: string;
  missing: string[];
}

export function gateRefusedError(refusal: GateRefusal): TenboxError {
  const { detail, missing } = refusal;
  return new TenboxError(detail, "gate-refused", { missing });
}
