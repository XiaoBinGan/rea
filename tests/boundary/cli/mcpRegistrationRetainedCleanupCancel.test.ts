import { setImmediate as nextTurn } from "node:timers/promises";
import { expect, it, vi } from "vitest";
import { createCli } from "../../../src/cli.js";
import { closeCliResources } from "../../../src/cli/cliResources.js";
import { ArtifactResourceScope } from "../../../src/resources/ArtifactResourceScope.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { registrationEnvironment } from "../../support/cli/registrationEnvironment.js";
import { serveInProcessCli } from "../../support/cli/serveInProcessCli.js";
import { phaseGate } from "../../support/lifecycleHarness.js";

const registrationArguments = [
  "mcp",
  "add",
  "--agent",
  "fixture-not-a-client",
  "--command",
  "fixture-mcp",
  "--json",
];

it("cancels MCP registration waiting for retained resource cleanup", async () => {
  await closeCliResources();
  const home = await createTestTempDirectory("rea-mcp-retained-cleanup-");
  const cli = createCli(await registrationEnvironment(home));
  const runs = vi.spyOn(ArtifactResourceScope.prototype, "run");
  const cleanup = phaseGate();
  const listeners = new Set(process.listeners("SIGINT"));
  const previousExitCode = process.exitCode;
  process.exitCode = undefined;
  let registration: ReturnType<typeof serveInProcessCli> | undefined;
  try {
    const first = await serveInProcessCli(cli, registrationArguments);
    expect(first.exitCode, first.stdout).toBe(1);
    const scope = runs.mock.contexts.find(
      (value): value is ArtifactResourceScope =>
        value instanceof ArtifactResourceScope,
    );
    if (scope === undefined)
      throw new Error("Expected registration to enter its resource scope");
    scope.retain({
      kind: "lease",
      resource: "fixture retained registration cleanup",
      lease: { release: () => cleanup.hold() },
    });
    registration = serveInProcessCli(cli, registrationArguments);
    await cleanup.reached(registration, "retained registration cleanup");
    const installed = process
      .listeners("SIGINT")
      .filter((listener) => !listeners.has(listener));
    expect(installed).toHaveLength(1);
    installed[0]!("SIGINT");
    const outcome = await Promise.race([
      registration.then(
        (result) => ({ kind: "settled" as const, result }),
        (cause: unknown) => ({ kind: "rejected" as const, cause }),
      ),
      nextTurn().then(() => ({ kind: "waiting" as const })),
    ]);
    expect(outcome.kind).not.toBe("waiting");
    if (outcome.kind !== "settled")
      throw new Error("Expected cancelled registration to settle", {
        cause: outcome,
      });
    expect(outcome.result.exitCode).toBe(1);
    expect(JSON.parse(outcome.result.stdout)).toMatchObject({
      code: "VALIDATION_ERROR",
      message: "Analysis operation was cancelled: MCP registration selection",
      error: { code: "cancelled" },
      fieldErrors: [{ path: "agent" }],
    });
    expect(new Set(process.listeners("SIGINT"))).toEqual(listeners);
    expect(scope.hasPending).toBe(true);
    cleanup.release();
    await scope.retryCleanup();
    expect(scope.hasPending).toBe(false);
    const later = await serveInProcessCli(cli, registrationArguments);
    expect(later.exitCode, later.stdout).toBe(1);
    expect(JSON.parse(later.stdout)).toMatchObject({
      code: "VALIDATION_ERROR",
      fieldErrors: [{ path: "agent" }],
    });
  } finally {
    cleanup.release();
    runs.mockRestore();
    await registration?.catch(() => undefined);
    await closeCliResources();
    process.exitCode = previousExitCode;
  }
});
