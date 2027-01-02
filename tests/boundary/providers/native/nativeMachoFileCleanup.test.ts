import { writeFile, type FileHandle } from "node:fs/promises";
import { join } from "node:path";
import { setImmediate as nextTurn } from "node:timers/promises";
import { expect, it } from "vitest";

import { inspectionImage } from "../../../../src/native/NativeMachoInspection.fixture.js";
import { NativeMacOSProvider } from "../../../../src/native/NativeMacOSProvider.js";
import {
  NativeFixtureRunner,
  nativeFixture,
  nativeMachoTargetForFile,
} from "../../../fixtures/nativeCommands.js";
import { createTestTempDirectory } from "../../../fixtures/temporaryDirectory.js";
import { phaseGate } from "../../../support/lifecycleHarness.js";
import {
  interceptFileHandles,
  interceptHandleClose,
} from "../../../support/interceptFileHandles.js";

it.each(["inspect_macho", "list_architectures"] as const)(
  "cancels %s while a retained Mach-O target descriptor closes",
  async (operation) => {
    const root = await createTestTempDirectory("rea-native-macho-close-");
    const path = join(root, "selected.macho");
    await writeFile(path, inspectionImage());
    const client = new NativeMacOSProvider(
      {},
      new NativeFixtureRunner({ lipo: await nativeFixture("lipo-thin.txt") }),
      "darwin",
    ).createClient(await nativeMachoTargetForFile(path));
    const primary = Object.assign(new Error("controlled Mach-O read failure"), {
      code: "EIO",
    });
    const cleanup = new Error("controlled Mach-O close failure");
    const retry = phaseGate<FileHandle>();
    let attempts = 0;
    interceptFileHandles(
      "read",
      async ({ handle }) => {
        interceptHandleClose(handle, async (attempt, close) => {
          attempts = attempt;
          if (attempt === 1) throw cleanup;
          await retry.hold(handle);
          await close();
        });
        throw primary;
      },
      { once: true },
    );
    const first = await client.execute(operation, {});
    if (first.ok) throw new Error("Expected retained cleanup failure");
    expect(first.error.cleanupIncomplete).toBe(true);
    expect(first.error.cleanupResources).toContain(path);
    const controller = new AbortController();
    const reason = new Error(
      "cancel while waiting for the retained Mach-O target descriptor",
    );
    const pending = client.execute(
      operation,
      {},
      { signal: controller.signal },
    );
    try {
      await retry.reached(pending, reason.message);
      controller.abort(reason);
      const outcome = await Promise.race([pending, nextTurn()]);
      if (outcome === undefined)
        throw new Error(
          "Cancellation stayed queued behind the Mach-O target descriptor close",
        );
      if (outcome.ok) throw new Error("Expected cancellation");
      expect(outcome.error).toMatchObject({
        _tag: "AnalysisCancelledError",
        operation,
        cause: reason,
      });
      expect(attempts).toBe(2);
    } finally {
      retry.release();
      await pending.catch(() => undefined);
      await client.close();
    }
  },
);
