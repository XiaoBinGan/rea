import { setImmediate as nextTurn } from "node:timers/promises";
import { expect, it, vi } from "vitest";

import { AnalysisCancelledError } from "../../../src/domain/analysisErrorCore.js";
import { ProviderCleanupError } from "../../../src/domain/providerCleanupError.js";
import { err, ok as resultOk } from "../../../src/domain/result.js";
import type { AnalysisClient } from "../../../src/ports/AnalysisProvider.js";
import {
  createBinarySessionTargets,
  createCacheProvider,
  createTestBinarySession,
} from "../../fixtures/binarySession.js";
import { phaseGate } from "../../support/lifecycleHarness.js";

it("cancels an external mutation waiting for retained provider cleanup", async () => {
  const [target] = await createBinarySessionTargets();
  const clientFailure = new ProviderCleanupError("fixture", ["client-run"], {
    reason: "controlled provider close failure",
  });
  const gate = phaseGate();
  let closes = 0;
  const base = createCacheProvider([]);
  const closed: AnalysisClient["close"] = () => Promise.resolve(resultOk(null));
  const session = createTestBinarySession({
    ...base,
    createClient: (...args) => {
      const client = base.createClient(...args);
      return {
        ...client,
        close: async () => {
          closes += 1;
          if (closes === 1) return err(clientFailure);
          await gate.hold();
          return closed();
        },
      };
    },
  });
  const controller = new AbortController();
  const reason = new Error("cancel while retrying provider cleanup");
  const mutation = vi.fn(async () => resultOk("observed"));
  let pending:
    | ReturnType<typeof session.withAdmittedExternalMutation>
    | undefined;
  try {
    expect((await session.open(target)).ok).toBe(true);
    expect(
      (
        await session.execute("address_name", {
          address: "0x1000",
          document: "fixture",
        })
      ).ok,
    ).toBe(true);
    const failed = await session.close();
    if (failed.ok) throw new Error("Expected retained provider cleanup");
    expect(failed.error.cleanupIncomplete).toBe(true);
    expect(closes).toBe(1);
    expect(await session.status()).toMatchObject({
      open: false,
      cleanup_pending: true,
    });

    pending = session.withAdmittedExternalMutation(
      undefined,
      controller.signal,
      mutation,
      (_value, error) => error,
    );
    await gate.reached(pending, "retained provider cleanup retry");
    controller.abort(reason);
    const outcome = await Promise.race([
      pending,
      nextTurn("waiting for retained cleanup" as const),
    ]);
    if (typeof outcome === "string") throw new Error(outcome);
    if (outcome.ok) throw new Error("Expected external mutation cancellation");
    expect(outcome.error).toBeInstanceOf(AnalysisCancelledError);
    expect(outcome.error).toMatchObject({
      operation: "execute_rizin_command",
      cause: reason,
    });
    expect(mutation).not.toHaveBeenCalled();
    expect(closes).toBe(2);
    expect(await session.status()).toMatchObject({
      open: false,
      cleanup_pending: true,
    });
    gate.release();
    await vi.waitFor(
      async () => {
        expect(await session.status()).toMatchObject({
          open: false,
          cleanup_pending: false,
        });
      },
      { timeout: 5_000 },
    );
    expect(closes).toBe(2);
    expect((await session.close()).ok).toBe(true);
  } finally {
    gate.release();
    await pending?.catch(() => undefined);
    await session.close();
  }
});
