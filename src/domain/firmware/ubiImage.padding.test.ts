import { crc32 } from "node:zlib";

import { expect, it } from "vitest";

import { parseUbiImage } from "./ubiImage.js";
import { twoVolumeUbiImage } from "./ubiImage.fixture.js";

const ubiCrc = (bytes: Uint8Array): number => ~crc32(bytes) >>> 0;

it("reports nonzero reserved bytes in EC and VID headers as unknown coverage", async () => {
  const bytes = twoVolumeUbiImage();
  bytes[28] = 0x7a;
  bytes.writeUInt32BE(ubiCrc(bytes.subarray(0, 60)), 60);
  const vid = 2 * 2048 + 64;
  bytes[vid + 48] = 0x55;
  bytes.writeUInt32BE(ubiCrc(bytes.subarray(vid, vid + 60)), vid + 60);
  const parsed = await parseUbiImage(bytes.length, (offset, length) =>
    bytes.subarray(offset, offset + length),
  );
  if (!parsed.ok) throw parsed.error;
  expect(parsed.value.coverage).toBe("unknown");
  expect(parsed.value.limitations).toEqual([
    expect.stringContaining(
      "2 nonzero byte(s) in UBI erase-counter and volume-identifier header reserved fields, the first at offset 28",
    ),
  ]);
});
