import { describe, expect, test } from "bun:test";
import { z } from "zod";
import { jsons, objects, strings } from "./utils.ts";

describe("strings.isWholeNumber", () => {
  test("accepts whole numbers", () => {
    expect(strings.isWholeNumber("0")).toBe(true);
    expect(strings.isWholeNumber("123")).toBe(true);
  });
  test("rejects everything else", () => {
    for (const s of ["", "-1", "1.5", "12a", " 1"]) expect(strings.isWholeNumber(s)).toBe(false);
  });
});

describe("jsons.parse", () => {
  test("returns the parsed value, arrays included", () => {
    expect(jsons.parse('[{"a":1}]')).toEqual([{ a: 1 }]);
    expect(jsons.parse("null")).toBeNull();
  });
  test("returns undefined when the text is not JSON", () => {
    expect(jsons.parse("{nope")).toBeUndefined();
  });
});

describe("jsons.check", () => {
  const Shape = z.object({ id: z.string() });

  test("gives the value when the text is JSON of the shape", () => {
    expect(jsons.check(Shape, '{"id":"a"}')).toEqual({ ok: true, value: { id: "a" } });
  });
  test("gives the issues when the JSON does not fit the shape", () => {
    expect(jsons.check(Shape, '{"id":1}')).toEqual({
      ok: false,
      issues: ["id: Invalid input: expected string, received number"],
    });
  });
  test("says not JSON when the text is not JSON", () => {
    expect(jsons.check(Shape, "{nope")).toEqual({ ok: false, issues: ["not JSON"] });
  });
});

describe("objects.isRecord", () => {
  test("is true for an object, also an empty one", () => {
    expect(objects.isRecord({ a: 1 })).toBe(true);
    expect(objects.isRecord({})).toBe(true);
  });
  test("is false for null, an array and a value that is not an object", () => {
    for (const value of [null, undefined, [1], "a", 1, true]) {
      expect(objects.isRecord(value)).toBe(false);
    }
  });
});
