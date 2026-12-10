import { expect, it } from "vitest";

import { analysisErrorWithCancellation } from "./analysisErrorCancellation.js";
import {
  AnalysisInputError,
  AnalysisCancelledError,
} from "./analysisErrorCore.js";

const operation = () => new AnalysisInputError("inspect_thing");

it("returns the cancellation itself when nothing failed first", () => {
  const cancellation = new AnalysisCancelledError("inspect_thing");
  expect(analysisErrorWithCancellation(undefined, cancellation)).toBe(
    cancellation,
  );
});

it("retains the cancellation beside an established failure", () => {
  const failure = operation();
  const cancellation = new AnalysisCancelledError("inspect_thing");
  const result = analysisErrorWithCancellation(failure, cancellation);
  expect(result).toBe(failure);
  expect(
    result.secondaryFailures.some((secondary) => secondary === cancellation),
  ).toBe(true);
});

it("retains the same cancellation only once", () => {
  const failure = operation();
  const cancellation = new AnalysisCancelledError("inspect_thing");
  analysisErrorWithCancellation(failure, cancellation);
  analysisErrorWithCancellation(failure, cancellation);
  expect(
    failure.secondaryFailures.filter((secondary) => secondary === cancellation),
  ).toHaveLength(1);
});
