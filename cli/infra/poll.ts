export interface Poll<T> {
  check: () => Promise<T | null>;
  deadlineMs: number;
  intervalMs: number;
}

export async function pollUntil<T>(poll: Poll<T>): Promise<T | null> {
  let found = await poll.check();
  while (found === null) {
    const left = poll.deadlineMs - Date.now();
    if (left <= 0) return null;
    await Bun.sleep(Math.min(left, poll.intervalMs));
    found = await poll.check();
  }
  return found;
}
