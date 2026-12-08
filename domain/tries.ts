import { jsons } from "./utils.ts";

const RECORD_ITEMS = 50;
const BYTES_PER_KIB = 1024;
const RECORD_KIB = 64;

const TRY_RECORD_LIMIT = { items: RECORD_ITEMS, bytes: RECORD_KIB * BYTES_PER_KIB } as const;

export interface Limited<T> {
  value: T;
  truncated: boolean;
}

const encoder = new TextEncoder();

function byteLength(text: string): number {
  return encoder.encode(text).length;
}

function fitsInRecord(value: unknown): boolean {
  return byteLength(JSON.stringify(value)) <= TRY_RECORD_LIMIT.bytes;
}

export function limitItems<T>(items: T[]): Limited<T[]> {
  const kept = items.slice(0, TRY_RECORD_LIMIT.items);
  while (kept.length > 0 && !fitsInRecord(kept)) kept.pop();
  return { value: kept, truncated: kept.length < items.length };
}

function limitText(text: string): Limited<string> {
  if (byteLength(text) <= TRY_RECORD_LIMIT.bytes) return { value: text, truncated: false };
  const bytes = encoder.encode(text).slice(0, TRY_RECORD_LIMIT.bytes);
  const kept = new TextDecoder().decode(bytes).replace(/�$/, "");
  return { value: kept, truncated: true };
}

export function answerOf(text: string): unknown {
  return jsons.parse(text) ?? text;
}

export function limitAnswer(text: string): Limited<unknown> {
  const limited = limitText(text);
  if (limited.truncated) return limited;
  return { value: answerOf(text), truncated: false };
}

export function truncatedField(truncated: boolean): { truncated?: true } {
  return truncated ? { truncated: true } : {};
}
