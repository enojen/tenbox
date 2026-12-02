import { describe, expect, test } from "bun:test";
import { badFileError, badInputError, errorMessage } from "./index.ts";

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

describe("badInputError", () => {
  test("names the input and its issues, with code bad-input", () => {
    const error = badInputError("the report draft", ["why: required"]);
    expect(error.message).toBe("the report draft is not valid: why: required");
    expect(error.code).toBe("bad-input");
    expect(error.details).toEqual(["why: required"]);
  });
});
