import { TenboxError } from "./index.ts";

export function noTenportError(): TenboxError {
  return new TenboxError("no Tenport; set TENPORT_URL and TENPORT_TOKEN", "no-tenport");
}

export function noGateError(head: string): TenboxError {
  return new TenboxError(`no gate.passed at HEAD ${head}; run tenbox done first`, "no-gate");
}

export interface GateRefusal {
  task: string;
  missing: string[];
  unproved: string[];
}

export function gateRefusedError(refusal: GateRefusal): TenboxError {
  const { task, missing, unproved } = refusal;
  const named = missing.map((gap) => (gap === "proof" ? namedProof(unproved) : gap));
  return new TenboxError(`the gate refuses ${task}: missing ${named.join(", ")}`, "gate-refused", {
    missing,
  });
}

function namedProof(unproved: string[]): string {
  if (unproved.length === 0) return "proof";
  return `proof (${unproved.map((behaviour) => JSON.stringify(behaviour)).join(", ")})`;
}
