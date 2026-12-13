import { type ParseArgsOptionsConfig, parseArgs } from "node:util";
import { CHECK_TIER, CHECK_TIERS, type CheckTier } from "../domain/checks.ts";
import { errorMessage } from "../domain/errors/index.ts";
import { usageError } from "../domain/errors/usage.ts";
import { type TaskId, taskId } from "../domain/ids.ts";
import { strings } from "../domain/utils.ts";

type OptionValue = string | boolean | Array<string | boolean> | undefined;
export type Values = Record<string, OptionValue>;

export interface ParsedArgs {
  values: Values;
  positionals: string[];
}

export interface ArgSpec {
  usage: string;
  options: ParseArgsOptionsConfig;
  actionOptions?: Record<string, ParseArgsOptionsConfig>;
}

export function parseCommandArgs(spec: ArgSpec, args: string[]): ParsedArgs {
  try {
    return parseArgs({
      args,
      options: optionsOfAction(spec, args[0]),
      allowPositionals: true,
      allowNegative: true,
      strict: true,
    });
  } catch (e) {
    throw usageError(`${errorMessage(e)}\nusage: ${spec.usage}`);
  }
}

function optionsOfAction(spec: ArgSpec, action: string | undefined): ParseArgsOptionsConfig {
  if (action === undefined || !Object.hasOwn(spec.actionOptions ?? {}, action)) return spec.options;
  return spec.actionOptions?.[action] ?? spec.options;
}

export function idArg(positionals: string[], usage: string): TaskId {
  const raw = positionals[0];
  if (!raw) throw usageError(`usage: ${usage}`);
  return taskId(raw);
}

export function positiveIntValue(values: Values, name: string): number | undefined {
  const value = values[name];
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !strings.isWholeNumber(value)) {
    throw usageError(`--${name} must be a whole number`);
  }
  if (Number(value) === 0) throw usageError(`--${name} must be greater than 0`);
  return Number(value);
}

export function stringValue(values: Values, name: string): string | undefined {
  const value = values[name];
  return typeof value === "string" ? value : undefined;
}

export function stringListValue(values: Values, name: string): string[] {
  const value = values[name];
  return Array.isArray(value) ? value.filter((v) => typeof v === "string") : [];
}

export function flagValue(values: Values, name: string): boolean {
  return values[name] === true;
}

export function tierValue(values: Values): CheckTier {
  const value = stringValue(values, "tier") ?? CHECK_TIER.fast;
  const tier = CHECK_TIERS.find((candidate) => candidate === value);
  if (tier === undefined) throw usageError(`--tier must be ${CHECK_TIERS.join(" or ")}`);
  return tier;
}

export interface TextFlag {
  values: Values;
  name: string;
  usage: string;
}

export function textValue(flag: TextFlag): string {
  const value = stringValue(flag.values, flag.name);
  if (value === undefined || !strings.hasText(value))
    throw usageError(`--${flag.name} is required and must not be empty\nusage: ${flag.usage}`);
  return value;
}

export function textListValue(flag: TextFlag): string[] {
  const list = stringListValue(flag.values, flag.name);
  if (!list.every(strings.hasText))
    throw usageError(`--${flag.name} must not be empty\nusage: ${flag.usage}`);
  return list;
}
