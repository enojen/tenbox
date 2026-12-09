import { type ProcessResult, processes } from "../infra/processes.ts";

type FakeAnswer = Partial<ProcessResult>;

export type FakeTool = (args: string[]) => FakeAnswer | Promise<FakeAnswer>;

const fakes = new Map<string, FakeTool>();
const realRun = processes.run;

processes.run = async (cmd, options) => {
  const [name = "", ...args] = cmd;
  const fake = fakes.get(name);
  if (fake === undefined) return realRun(cmd, options);
  const answer = await fake(args);
  return {
    exitCode: answer.exitCode ?? 0,
    stdout: answer.stdout ?? "",
    stderr: answer.stderr ?? "",
    timedOut: answer.timedOut ?? false,
    silenceTimedOut: answer.silenceTimedOut ?? false,
  };
};

export function fakeTool(name: string, fake: FakeTool): void {
  fakes.set(name, fake);
}

export function clearFakeTools(): void {
  fakes.clear();
}

export function fakeDocker(answer: FakeTool = () => ({})): string[][] {
  const calls: string[][] = [];
  fakeTool("docker", (args) => {
    calls.push(args);
    return answer(args);
  });
  return calls;
}
