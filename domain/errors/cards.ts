import { TenboxError } from "./index.ts";

export function cardUnansweredError(card: string, seconds: number): TenboxError {
  return new TenboxError(`card ${card} had no answer in ${seconds} s`, "card-unanswered");
}

export function noCardError(id: string): TenboxError {
  return new TenboxError(`${id} has no open card; nothing to answer`, "no-card");
}
