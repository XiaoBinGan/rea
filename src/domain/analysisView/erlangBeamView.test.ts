import { expect, it } from "vitest";

import { projectView } from "../../../tests/fixtures/projectAnalysisView.js";

const report = () => ({
  artifact: {
    path: "/fixtures/example.beam",
    sha256: "a".repeat(64),
    bytes: 14400,
  },
  form: { location: { offset: 0, bytes: 14400 }, size: 14400 },
  chunks: [],
  atoms: null,
  atom_encoding: "utf8",
  exports: null,
  imports: [],
  lambdas: null,
  code: null,
  module: "example",
  coverage: { status: "complete", examined_chunks: 0, atoms: 0 },
  limitations: ["shared caveat", "report caveat"],
});

it("counts the deduplicated parent and report limitations in the summary", () => {
  const parent = {
    evidenceId: `ev_${"b".repeat(64)}`,
    operation: "inspect_erlang_beam",
    predicateType: "rea.analysis",
    normalizedResult: report(),
    limitations: ["parent caveat", "shared caveat"],
  };
  const view = projectView(parent, { kind: "summary" });
  if (view.kind !== "summary") throw new Error("expected summary");
  expect(view.limitations).toEqual([
    "parent caveat",
    "report caveat",
    "shared caveat",
  ]);
  expect(view.summary).toMatchObject({ limitation_count: 3 });
});
