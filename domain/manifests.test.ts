import { describe, expect, test } from "bun:test";
import { listUnknownKeys, mergeManifest } from "./manifests.ts";
import { jsons } from "./utils.ts";

test("a __proto__ key of a layer does not change the prototype of the manifest", () => {
  const layer = jsons.parse(`{"__proto__": {"polluted": true}, "project": "demo"}`);
  const m = mergeManifest([{ file: "tenbox.yaml", value: layer }]);
  expect(Object.getPrototypeOf(m)).toBe(Object.prototype);
  expect("polluted" in m).toBe(false);
  expect(m.project).toBe("demo");
});

test("a later layer merges into objects key by key and replaces values", () => {
  const m = mergeManifest([
    { file: "tenbox.yaml", value: { checks: { a: "x", b: "y" }, model: "sonnet" } },
    { file: "tenbox.local.yaml", value: { checks: { b: "z" }, model: "opus" } },
  ]);
  expect([m.checks.fast, m.model]).toEqual([{ a: "x", b: "z" }, "opus"]);
});

test("listUnknownKeys names the top-level keys the manifest does not know", () => {
  const layer = { file: "tenbox.yaml", value: { project: "demo", tracker: {}, chekcs: {} } };
  expect(listUnknownKeys(layer)).toEqual(["tracker", "chekcs"]);
  expect(listUnknownKeys({ file: "tenbox.yaml", value: null })).toEqual([]);
});

describe("mergeManifest", () => {
  test("layers merge in order, and unknown keys are left out of the manifest", () => {
    const m = mergeManifest([
      {
        file: "tenbox.yaml",
        value: {
          project: "demo",
          checks: { unit: "bun test" },
          tracker: { kind: "clickup" },
          services: { api: {} },
        },
      },
      { file: "tenbox.local.yaml", value: { model: "opus" } },
      { file: "override.yaml", value: { checks: { unit: "bun test --bail" } } },
    ]);
    expect(m.project).toBe("demo");
    expect(m.checks).toEqual({ fast: { unit: "bun test --bail" }, full: {} });
    expect(m.model).toBe("opus");
    expect("tracker" in m).toBe(false);
    expect("services" in m).toBe(false);
  });
  test("empty gives defaults", () => {
    const m = mergeManifest([]);
    expect(m.checks).toEqual({ fast: {}, full: {} });
    expect(m.base).toBe("main");
  });
  test("checks take the two tiers; the flat form is the fast tier", () => {
    const tiers = { fast: { a: "x" }, full: { b: "y" } };
    const tiered = mergeManifest([{ file: "tenbox.yaml", value: { checks: tiers } }]);
    expect(tiered.checks).toEqual(tiers);
    const onlyFull = mergeManifest([
      { file: "tenbox.yaml", value: { checks: { full: { b: "y" } } } },
    ]);
    expect(onlyFull.checks).toEqual({ fast: {}, full: { b: "y" } });
  });
  test("a flat layer and a tiered layer merge into the tiers", () => {
    const flat = { file: "tenbox.yaml", value: { checks: { lint: "x" } } };
    const tiered = { file: "tenbox.local.yaml", value: { checks: { full: { e2e: "y" } } } };
    const expected = { fast: { lint: "x" }, full: { e2e: "y" } };
    expect(mergeManifest([flat, tiered]).checks).toEqual(expected);
    expect(mergeManifest([tiered, flat]).checks).toEqual(expected);
  });
  test("a check name in both tiers is a manifest error naming it", () => {
    const checks = { fast: { lint: "x" }, full: { lint: "y" } };
    expect(() => mergeManifest([{ file: "tenbox.yaml", value: { checks } }])).toThrow(/lint/);
  });
  test("bad values are reported with their path", () => {
    expect(() => mergeManifest([{ file: "tenbox.yaml", value: { checks: { unit: 42 } } }])).toThrow(
      /checks\.fast\.unit/,
    );
    expect(() => mergeManifest([{ file: "tenbox.yaml", value: [1] }])).toThrow(/mapping/);
  });
});

describe("names", () => {
  test("defaults", () => {
    expect(mergeManifest([]).names).toEqual({ branch: "feat/{id}", session: "tenbox-{id}" });
  });
  test("one {id} each, the branch safe for git", () => {
    expect(
      mergeManifest([{ file: "tenbox.yaml", value: { names: { branch: "task/{id}" } } }]).names
        .branch,
    ).toBe("task/{id}");
    for (const branch of ["feat/", "feat/{id}/{id}", "feat/{id}..x", "feat {id}"]) {
      expect(() => mergeManifest([{ file: "tenbox.yaml", value: { names: { branch } } }])).toThrow(
        /names\.branch/,
      );
    }
    for (const session of ["tb", "{id}-{id}"]) {
      expect(() => mergeManifest([{ file: "tenbox.yaml", value: { names: { session } } }])).toThrow(
        /names\.session/,
      );
    }
    const dotted = { file: "tenbox.yaml", value: { names: { session: "tb.{id}" } } };
    expect(mergeManifest([dotted]).names.session).toBe("tb.{id}");
  });
  test("an unknown key, such as the old tmux, is an error", () => {
    const old = { file: "tenbox.yaml", value: { names: { tmux: "tb-{id}" } } };
    expect(() => mergeManifest([old])).toThrow(/names.*tmux/);
  });
});

test("project name cannot leave the worktree root", () => {
  expect(() => mergeManifest([{ file: "tenbox.yaml", value: { project: "../x" } }])).toThrow(
    /project: letters, digits, _ and - only: it becomes a directory under the worktree root/,
  );
});

describe("id", () => {
  const load = (id: unknown) => mergeManifest([{ file: "tenbox.yaml", value: { id } }]);
  test("a valid id loads", () => {
    expect(String(load("k7f3qa").id)).toBe("k7f3qa");
  });
  test("no id gives undefined", () => {
    expect(mergeManifest([]).id).toBeUndefined();
  });
  test("a bad id fails with the key and the rule", () => {
    for (const id of ["K7F3QA", "k7f3q", "k7f3qa1", "k7-3qa"]) {
      expect(() => load(id)).toThrow(/id: 6 characters, a-z and 0-9/);
    }
  });
});

test("the manifest parses try.code, and a try with an empty glob is refused", () => {
  const code = ["crates/*/src/**", "Cargo.toml"];
  const m = mergeManifest([{ file: "tenbox.yaml", value: { try: { code } } }]);
  expect(m.try?.code).toEqual(code);
  const empty = { file: "tenbox.yaml", value: { try: { code: [""] } } };
  expect(() => mergeManifest([empty])).toThrow();
});

test("the manifest parses try.runtime none, and refuses another value", () => {
  const none = { file: "tenbox.yaml", value: { try: { runtime: "none" } } };
  expect(mergeManifest([none]).try?.runtime).toBe("none");
  const other = { file: "tenbox.yaml", value: { try: { runtime: "compose" } } };
  expect(() => mergeManifest([other])).toThrow();
});
