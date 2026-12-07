import { expect, test } from "bun:test";
import { authorOfIdent } from "./runs.ts";

test("authorOfIdent reads the name and the email of a git ident", () => {
  const ident = "Ada Lovelace <ada@example.com> 1796000000 +0100";

  expect(authorOfIdent(ident)).toEqual({ name: "Ada Lovelace", email: "ada@example.com" });
});

test("authorOfIdent is null for a text that is not a git ident", () => {
  expect(authorOfIdent("nobody")).toBeNull();
});
