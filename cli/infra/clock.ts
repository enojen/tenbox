export const elapsedMs = (started: number): number => Math.round(performance.now() - started);

export const sleepMs = (ms: number): Promise<void> => Bun.sleep(ms);
