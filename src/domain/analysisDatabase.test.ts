import { expect, it } from "vitest";

import { hasIdaDatabaseSignature } from "./analysisDatabase.js";

it.each([
  ["IDA1", true],
  ["IDA2", true],
] as const)("recognizes the %s database signature", (text, expected) => {
  expect(hasIdaDatabaseSignature(Buffer.from(text, "latin1"))).toBe(expected);
});

it.each([
  ["a shorter prefix", Buffer.from("IDA", "latin1")],
  ["an empty buffer", Buffer.alloc(0)],
  ["a different fourth byte", Buffer.from("IDA3", "latin1")],
  ["a different first byte", Buffer.from("XDA1", "latin1")],
] as const)("rejects %s", (_label, bytes) => {
  // The predicate answers "does this look like a saved database", not "is the
  // database valid", so an unknown variant is simply not recognized here.
  expect(hasIdaDatabaseSignature(bytes)).toBe(false);
});
