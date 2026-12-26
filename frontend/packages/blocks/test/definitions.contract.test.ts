import assert from "node:assert/strict";
import { test } from "vitest";
import { assertStableKeys } from "../src/internal/definitions";

test("stable definition keys accept empty sets and distinct domain names", () => {
  assertStableKeys([], "test");
  assertStableKeys(["name", "address.city", "save"], "test");
});
test("keys cannot be empty, padded or duplicates even before hidden filtering", () => {
  for (const keys of [[""], [" "], [" name"], ["name "], ["name", "name"]]) {
    assert.throws(() => assertStableKeys(keys, "definitions"), /identit/);
  }
});
test("JavaScript callers do not bypass runtime identity validation", () => {
  assert.throws(
    () => assertStableKeys([42 as unknown as string], "definitions"),
    /identities/,
  );
});
