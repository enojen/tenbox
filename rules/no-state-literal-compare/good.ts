const PULL_REQUEST_STATE = { created: "created", updated: "updated" } as const;
declare const pullRequest: { state: string; title: string };
declare const value: unknown;

export const created = pullRequest.state === PULL_REQUEST_STATE.created;
export const titled = pullRequest.title === "TEN-1";
export const isText = typeof value === "string";
export const empty = pullRequest.state === "".trim();
