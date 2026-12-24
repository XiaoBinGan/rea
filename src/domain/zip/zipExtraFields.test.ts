import { expect, it } from "vitest";

import { BinaryReader } from "../binaryContainer.js";
import { lastZipExtraField } from "./zipExtraFields.js";

it("rejects a trailing extra-field fragment shorter than its header", () => {
  const reader = new BinaryReader(Buffer.from([0x34, 0x12, 0x56]), true, "zip");
  expect(lastZipExtraField(reader, 0, 3, 0x0001)).toEqual({
    ok: false,
    error: "overrun",
  });
});

it("keeps accepting complete extra fields", () => {
  const reader = new BinaryReader(
    Buffer.from([0x01, 0x00, 0x04, 0x00, 0xaa, 0xbb, 0xcc, 0xdd]),
    true,
    "zip",
  );
  expect(lastZipExtraField(reader, 0, 8, 0x0001)).toEqual({
    ok: true,
    value: { start: 4, end: 8 },
  });
});
