export const hasErrorCode = (e: unknown, codes: readonly string[]): boolean =>
  e instanceof Error && "code" in e && codes.includes(String(e.code));
