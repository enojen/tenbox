declare function readOutboxEvent(text: string): unknown;

export function samples(text: string): unknown {
  return readOutboxEvent(text);
}
