import { runCli } from "../main.ts";

export interface CliOutput {
  exitCode: number;
  out: string;
  err: string;
}

interface InProcessRun {
  args: string[];
  cwd: string;
  env: Record<string, string>;
}

type Write = typeof process.stdout.write;

export async function runInProcess(run: InProcessRun): Promise<CliOutput> {
  const saved = {
    cwd: process.cwd(),
    env: { ...process.env },
    out: process.stdout.write,
    err: process.stderr.write,
  };
  const out: string[] = [];
  const err: string[] = [];
  process.chdir(run.cwd);
  Object.assign(process.env, run.env);
  process.stdout.write = collect(out);
  process.stderr.write = collect(err);
  try {
    const exitCode = await runCli(run.args);
    return { exitCode, out: out.join(""), err: err.join("") };
  } finally {
    process.stdout.write = saved.out;
    process.stderr.write = saved.err;
    process.chdir(saved.cwd);
    restoreEnv(saved.env);
  }
}

function collect(chunks: string[]): Write {
  return (chunk: string | Uint8Array) => {
    chunks.push(typeof chunk === "string" ? chunk : new TextDecoder().decode(chunk));
    return true;
  };
}

function restoreEnv(saved: Record<string, string | undefined>): void {
  for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
  Object.assign(process.env, saved);
}
