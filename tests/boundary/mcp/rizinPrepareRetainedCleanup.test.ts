import type { CallToolResult } from "@modelcontextprotocol/server";
import { expect, it, vi } from "vitest";

import type { ReverseEngineeringService } from "../../../src/application/reverse/ReverseEngineeringService.js";
import type { AnalysisError } from "../../../src/domain/analysisErrorBase.js";
import { ok, type Result } from "../../../src/domain/result.js";
import { createDeferred } from "../../fixtures/deferred.js";
import { parseMcpToolError } from "../../fixtures/mcpToolError.js";
import {
  createReverseEngineeringMcpHarness,
  registerReverseEngineeringTools,
} from "../../support/reverseEngineeringMcpHarness.js";

it("cancels a Rizin command whose preparation waits for retained cleanup", async () => {
  const { server, handler } = createReverseEngineeringMcpHarness();
  const started = createDeferred<void>();
  const cleanup = createDeferred<Result<null, AnalysisError>>();
  const executeRizinCommandValidated = vi.fn();
  const service = {
    retryCleanup: vi.fn(() => {
      started.resolve();
      return cleanup.promise;
    }),
    executeRizinCommandValidated,
  } as unknown as ReverseEngineeringService;
  const withAdmittedExternalMutation = vi.fn();
  registerReverseEngineeringTools(server, service, {
    session: { withAdmittedExternalMutation },
  });
  const invoke = handler("execute_rizin_command");
  const controller = new AbortController();
  const response = invoke(
    { path: "package.json", command: "iI" },
    { mcpReq: { signal: controller.signal } },
  ) as Promise<CallToolResult>;

  await started.promise;
  controller.abort({ caller: "cancel while rizin cleanup retries" });

  const observed = await Promise.race([
    response,
    new Promise<never>((_, reject) => {
      setTimeout(
        () =>
          reject(
            new Error(
              "execute_rizin_command stayed blocked behind retained cleanup",
            ),
          ),
        250,
      );
    }),
  ]);
  cleanup.resolve(ok(null));

  expect(observed.isError).toBe(true);
  expect(parseMcpToolError(observed).error).toMatchObject({
    code: "cancelled",
    details: { operation: "execute_rizin_command" },
  });
  expect(withAdmittedExternalMutation).not.toHaveBeenCalled();
  expect(executeRizinCommandValidated).not.toHaveBeenCalled();
});
