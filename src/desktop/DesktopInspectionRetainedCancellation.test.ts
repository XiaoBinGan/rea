import { EventEmitter } from "node:events";
import { setImmediate as nextTurn } from "node:timers/promises";
import { expect, it, onTestFinished, vi } from "vitest";
import { failedInspectionDescriptor } from "../../tests/fixtures/processInspectionCleanup.js";
import { phaseGate } from "../../tests/support/lifecycleHarness.js";

vi.mock("../process/ProviderProcess.js", async (original) => ({
  ...(await original<typeof import("../process/ProviderProcess.js")>()),
  spawnOwnedProviderProcess: vi.fn(),
}));
vi.mock("./DesktopSessionObservations.js", async (original) => ({
  ...(await original<typeof import("./DesktopSessionObservations.js")>()),
  trackProcess: vi.fn(async () => {}),
}));

import { spawnOwnedProviderProcess } from "../process/ProviderProcess.js";
import { ProcessOwnershipIdentityBatchFailure } from "../process/ProcessInspectionCancellation.js";
import { systemProcessOwnershipHost } from "../process/ProcessOwnershipObservation.js";
import { runDesktopSession } from "./DesktopApplicationSession.js";
import type { X11WindowObserver } from "./X11WindowObserver.js";

it.skipIf(process.platform !== "linux" && process.platform !== "darwin")(
  "returns a cancelled desktop session while its retained inspection close is still pending",
  async () => {
    const file = await failedInspectionDescriptor();
    const batch = new ProcessOwnershipIdentityBatchFailure(
      [{ pid: 42, requestIndex: 0, cause: file.failure }],
      new Map(),
    );
    const child = Object.assign(new EventEmitter(), {
      pid: 42,
      stdout: null,
      stderr: null,
      exitCode: null as number | null,
      signalCode: null,
      kill: vi.fn((_signal?: NodeJS.Signals | number) => true),
    });
    const closeChild = () => {
      if (child.exitCode !== null) return;
      child.exitCode = 0;
      child.emit("exit", 0, null);
      child.emit("close", 0, null);
    };
    child.kill.mockImplementation(() => {
      closeChild();
      return true;
    });
    const cleanup = vi.fn(async () => {
      closeChild();
      return { cleaned: true as const, signaled: false };
    });
    let runId = "";
    vi.mocked(spawnOwnedProviderProcess).mockImplementation(async (input) => {
      runId = input.runId;
      return {
        process: child,
        ownership: {
          runId,
          leaderPid: 42,
          processGroupId: 42,
          expectedParentPid: 1,
        },
        cleanup,
      };
    });
    onTestFinished(() => {
      vi.restoreAllMocks();
      vi.mocked(spawnOwnedProviderProcess).mockReset();
    });
    vi.spyOn(systemProcessOwnershipHost, "prepare").mockRejectedValue(
      new Error("Unexpected native preparation"),
    );
    vi.spyOn(process, "kill").mockImplementation(() => {
      throw new Error("Unexpected native PID/group signal");
    });
    vi.spyOn(systemProcessOwnershipHost, "listProcesses").mockResolvedValue([
      {
        pid: 42,
        parentPid: 1,
        processGroupId: 42,
        state: "S",
        command: "fixture",
      },
    ]);
    vi.spyOn(systemProcessOwnershipHost, "environment").mockImplementation(
      async () => ({ REA_PROCESS_RUN_ID: runId }),
    );
    vi.spyOn(systemProcessOwnershipHost, "runTokens").mockImplementation(
      async () => new Map([[42, { state: "readable", runId }]]),
    );
    vi.spyOn(systemProcessOwnershipHost, "signalGroup").mockImplementation(
      () => {},
    );
    vi.spyOn(systemProcessOwnershipHost, "processIdentities").mockRejectedValue(
      batch,
    );

    const gate = phaseGate();
    const controller = new AbortController();
    const reason = new Error(
      "stop desktop capture during retained inspection retry",
    );
    let closes = 0;
    const originalClose = file.failure.owner.close.bind(file.failure.owner);
    vi.spyOn(file.failure.owner, "close").mockImplementation(async () => {
      closes += 1;
      if (closes === 1)
        throw new Error("controlled inspection cleanup retry failure");
      if (closes === 2) {
        controller.abort(reason);
        await gate.hold();
      }
      await originalClose();
    });

    const running = runDesktopSession({
      argv: ["authored-recording-child"],
      workingDirectory: "fixture",
      environment: {},
      windows: {
        sample: async () => {
          throw new Error("Unexpected window inspection");
        },
      } as unknown as X11WindowObserver,
      windowMatching: { names: new Set(), byPid: true },
      roots: [],
      maxDurationMs: 10_000,
      pollIntervalMs: 1,
      nextRequest: () => ({ kind: "stop" }),
      checkpoint: async () => {},
      report: async () => {},
      signal: controller.signal,
    });
    try {
      const outcome = await Promise.race([
        running,
        nextTurn("waiting for retained inspection cleanup" as const),
      ]);
      if (typeof outcome === "string") throw new Error(outcome);
      expect(closes).toBe(2);
      expect(child.kill.mock.calls).toEqual([["SIGTERM"]]);
      expect(cleanup).not.toHaveBeenCalled();
      expect(file.handle.fd).toBeGreaterThanOrEqual(0);
      expect(outcome.session.end_reason).toBe("cancelled");
      expect(outcome.session.cleanup.verified).toBe(false);
      expect(outcome.unreleased?.leases).toHaveLength(1);
      expect(outcome.unreleased?.inspectionCleanup?.causes[0]).toBe(batch);

      file.allow();
      gate.release();
      await outcome.unreleased!.leases[0]!.release();
      expect(file.handle.fd).toBe(-1);
      expect(cleanup).toHaveBeenCalledOnce();
      expect(outcome.unreleased!.leases[0]!.released).toBe(true);
    } finally {
      gate.release();
      file.allow();
      await running.catch(() => undefined);
    }
  },
);
