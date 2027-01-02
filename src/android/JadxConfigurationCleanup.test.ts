import { setImmediate as nextTurn } from "node:timers/promises";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { validateJadxConfiguration } from "./JadxConfiguration.js";
import { AnalysisError } from "../domain/analysisErrorBase.js";
import {
  ArtifactResourceScope,
  type ArtifactResourceOwner,
} from "../resources/ArtifactResourceScope.js";
import { spawnOwnedProviderProcess } from "../process/ProviderProcess.js";
import { createFakeJdk } from "../../tests/fixtures/android/jadxJavaHome.js";
import { writeJadxJarInventory } from "../../tests/fixtures/android/jadxJar.js";
import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import { phaseGate } from "../../tests/support/lifecycleHarness.js";

it.each(["caller", "deadline"] as const)(
  "cancels engine archive inspection while retained cleanup retries (%s)",
  async (origin) => {
    const root = await createTestTempDirectory("rea-jadx-archive-cleanup-");
    const jar = join(root, "jadx-headless-mcp.jar");
    await writeJadxJarInventory(jar);
    const javaHome = await createFakeJdk(root);
    const java = join(javaHome, "bin", "java");
    const resources = new ArtifactResourceScope();
    onTestFinished(() => resources.close());
    const gate = phaseGate();
    const owner: ArtifactResourceOwner = {
      kind: "lease",
      resource: jar,
      lease: { release: () => gate.hold() },
    };
    let retained = false;
    const caller = new AbortController();
    const deadline = new AbortController();
    const reason = new Error("Cancelled while engine archive cleanup retries");
    const configuration = { jar, java, jvmArguments: [] };
    const validation = validateJadxConfiguration(
      configuration,
      {},
      "inspect_android_package",
      {
        resourceOwner: resources.forCloseOwners(),
        signal:
          origin === "deadline"
            ? AbortSignal.any([caller.signal, deadline.signal])
            : caller.signal,
        ...(origin === "deadline"
          ? {
              operationDeadline: {
                signal: deadline.signal,
                timeoutMs: 1500,
              },
            }
          : {}),
        launcher: async (input) => {
          const spawned = await spawnOwnedProviderProcess({
            ...input,
            command: process.execPath,
            arguments: [
              "-e",
              'process.stdout.write("java.base@21\\njdk.compiler@21\\n")',
            ],
          });
          if (!retained) {
            retained = true;
            resources.retain(owner);
          }
          return spawned;
        },
      },
    );
    try {
      await gate.reached(validation, "retained engine archive cleanup");
      if (origin === "deadline") deadline.abort(reason);
      else caller.abort(reason);
      const outcome = await Promise.race([
        validation.then(
          () => "resolved" as const,
          (cause: unknown) => cause,
        ),
        nextTurn("waiting for retained engine archive cleanup" as const),
      ]);
      expect(outcome).not.toBe("waiting for retained engine archive cleanup");
      expect(outcome).toBeInstanceOf(AnalysisError);
      if (!(outcome instanceof AnalysisError)) throw outcome;
      expect(outcome).toMatchObject({
        _tag:
          origin === "deadline"
            ? "AnalysisTimeoutError"
            : "AnalysisCancelledError",
        operation: "inspect_android_package",
      });
      expect(outcome.cause).toBe(reason);
      expect(resources.hasPending).toBe(true);
    } finally {
      gate.release();
      await resources.retryCleanup();
      await validation.catch(() => {});
    }
    expect(resources.hasPending).toBe(false);
    await expect(
      validateJadxConfiguration(configuration, {}, "inspect_android_package", {
        resourceOwner: resources.forCloseOwners(),
      }),
    ).resolves.toBeUndefined();
  },
);
