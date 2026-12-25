import { expect, it } from "vitest";
import { Budget } from "../../../src/domain/budget.js";
import { readAmfPacket } from "../../../src/domain/swfAmf.js";

const packet = (body: string) =>
  Buffer.from("00000000000100000000ffffffff" + body, "hex");

it("indexes AMF0 dates and XML values in the shared reference table", () => {
  const body =
    "0a00000004" +
    "0b00000000000000000000" +
    "0f000000043c782f3e" +
    "070001" +
    "070002";
  const values = readAmfPacket(packet(body), new Budget(4096)).amf?.messages[0]
    ?.values;
  expect(values?.slice(1)).toEqual([
    { parent: 0, key: 0, kind: "date", value: 0 },
    { parent: 0, key: 1, kind: "xml", value: "<x/>" },
    { parent: 0, key: 2, kind: "reference", value: 1 },
    { parent: 0, key: 3, kind: "reference", value: 2 },
  ]);
});
