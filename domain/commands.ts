/** The tenbox CLI commands: the first word after `tenbox`. */
export const COMMAND = {
  start: "start",
  queue: "queue",
  check: "check",
  close: "close",
  pr: "pr",
  attach: "attach",
  agent: "agent",
  task: "task",
  report: "report",
} as const;

export type CommandName = (typeof COMMAND)[keyof typeof COMMAND];

export const COMMAND_NAMES = Object.values(COMMAND);
