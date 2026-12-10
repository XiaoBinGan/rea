import { expect, it } from "vitest";

import { addToMapSet } from "./addToMapSet.js";

it("creates the set for a new key and keeps it for later values", () => {
  const map = new Map<string, Set<string>>();
  addToMapSet(map, "a", "first");
  addToMapSet(map, "a", "second");
  addToMapSet(map, "b", "only");
  expect([...map.entries()]).toEqual([
    ["a", new Set(["first", "second"])],
    ["b", new Set(["only"])],
  ]);
});

it("reuses the existing set rather than replacing it", () => {
  // Readers hold the set they were handed, so replacing it would drop their view.
  const held = new Set<string>(["kept"]);
  const map = new Map([["a", held]] as const);
  addToMapSet(map, "a", "added");
  expect(held).toBe(map.get("a"));
  expect([...held]).toEqual(["kept", "added"]);
});

it("does not add a duplicate value twice", () => {
  const map = new Map<string, Set<string>>();
  addToMapSet(map, "a", "same");
  addToMapSet(map, "a", "same");
  expect([...map.get("a")!]).toEqual(["same"]);
});
