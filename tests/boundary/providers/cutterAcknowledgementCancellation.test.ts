import { chmod } from "node:fs/promises";
import { setImmediate as nextTurn } from "node:timers/promises";
import type { Socket } from "node:net";

import { expect, it, onTestFinished } from "vitest";

import {
  authenticatedServer,
  listenCutterServer,
  writeDescriptor,
} from "../../fixtures/cutterBridgeProtocol.js";
import { createDeferred } from "../../fixtures/deferred.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { CutterBridgeClient } from "../../../src/cutter/CutterBridgeClient.js";
import { ProviderCleanupError } from "../../../src/domain/providerCleanupError.js";

const sessionId = "27d3e3f1-f1e5-49ae-91ec-95af1f343a5a";
const token = "synthetic-cutter-bridge-token-for-test";
const retainedRequestId = "4b18ce4d-bf31-456e-ae31-e8c547b2f9db";

it("returns the caller's cancellation while a retained Cutter receipt is being acknowledged", async () => {
  const directory = await createTestTempDirectory(
    "rea-cutter-acknowledgement-cancel-",
  );
  await chmod(directory, 0o700);
  const acknowledgementArrived = createDeferred<void>();
  let acknowledgementConnection: Socket | undefined;
  let commands = 0;
  const peer = authenticatedServer(
    token,
    sessionId,
    (request, respond, connection) => {
      if (request.kind === "status") {
        respond({
          ok: true,
          session_id: sessionId,
          completed_connection: "0000000000000000",
          completed_commands: [
            { request_id: retainedRequestId, execution_state: "complete" },
          ],
        });
        return;
      }
      if (request.kind === "ack") {
        acknowledgementConnection = connection;
        acknowledgementArrived.resolve();
        return;
      }
      commands += 1;
      respond({
        ok: true,
        session_id: sessionId,
        execution_state: "complete",
      });
    },
    true,
  );
  const port = await listenCutterServer(peer);
  await writeDescriptor(directory, sessionId, port, token);
  const client = new CutterBridgeClient({ REA_CUTTER_BRIDGE_DIR: directory });
  onTestFinished(async () => {
    acknowledgementConnection?.destroy();
    await client.close();
    await new Promise<void>((resolve) => peer.close(() => resolve()));
  });

  const controller = new AbortController();
  const reason = new ProviderCleanupError(
    "caller-owned",
    ["opaque caller resource"],
    { reason: "caller metadata" },
  );
  const executing = client.execute({
    sessionId,
    expectedGeneration: 0,
    command: "pd 1",
    json: false,
    signal: controller.signal,
  });
  await acknowledgementArrived.promise;
  controller.abort(reason);
  let outcome: unknown = "waiting for the retained acknowledgement";
  for (let turn = 0; turn < 50 && typeof outcome === "string"; turn += 1) {
    outcome = await Promise.race([
      executing.then(
        () => undefined,
        (error: unknown) => error,
      ),
      nextTurn("waiting for the retained acknowledgement" as const),
    ]);
  }
  if (typeof outcome === "string") throw new Error(outcome);
  expect(outcome).toMatchObject({
    _tag: "AnalysisCancelledError",
    operation: "cutter_command",
    cleanupIncomplete: false,
  });
  if (!(outcome instanceof Error)) throw new Error("Expected cancellation");
  expect(outcome.cause).toBe(reason);
  expect(commands).toBe(0);
});
