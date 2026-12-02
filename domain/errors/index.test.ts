import { describe, expect, test } from "bun:test";
import { badFileError, errorMessage } from "./index.ts";

describe("errorMessage", () => {
  test("takes the message of an Error and stringifies anything else", () => {
    expect(errorMessage(new Error("boom"))).toBe("boom");
    expect(errorMessage("plain")).toBe("plain");
  });
});

describe("badFileError", () => {
  test("names the file and its issues, with code bad-file", () => {
    const error = badFileError(".tenbox/checks.json", ["commit: required", "tier: invalid"]);
    expect(error.message).toBe(".tenbox/checks.json is not valid: commit: required; tier: invalid");
    expect(error.code).toBe("bad-file");
    expect(error.details).toEqual(["commit: required", "tier: invalid"]);
  });
});
