import { mkdir, open as fsOpen, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { setImmediate } from "node:timers/promises";

import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { installLinuxHopper } from "../../../src/application/LinuxHopper.js";
import { createDoctorHostFixture } from "../../../src/application/Doctor.fixture.js";
import { skillDestinations } from "../../../src/application/SetupSkill.js";
import { systemSetupHost } from "../../../src/application/SetupHost.js";
import { RegularFileCleanupFailure } from "../../../src/filesystem/OwnedRegularFile.js";
import { AnalysisCancelledError } from "../../../src/domain/analysisErrorCore.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { phaseGate } from "../../support/lifecycleHarness.js";

vi.mock(
  import("../../../src/contracts/catalog/defaultCatalogIdentity.js"),
  () =>
    import("../../../src/contracts/catalog/defaultCatalogIdentity.fixture.js"),
);

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return { ...actual, open: vi.fn(actual.open) };
});

vi.mock("../../../src/application/LinuxHopper.js", async (load) => {
  const actual =
    await load<typeof import("../../../src/application/LinuxHopper.js")>();
  return {
    ...actual,
    installLinuxHopper: vi.fn(actual.installLinuxHopper),
  };
});

const openMock = vi.mocked(fsOpen);
let actualFs: typeof import("node:fs/promises");

beforeEach(async () => {
  actualFs =
    await vi.importActual<typeof import("node:fs/promises")>(
      "node:fs/promises",
    );
  openMock.mockImplementation((...args) => actualFs.open(...args));
});

afterEach(() => {
  openMock.mockReset();
  vi.mocked(installLinuxHopper).mockReset();
});

const createSkillManifest = async (
  prefix: string,
  platform: NodeJS.Platform,
  contents: string,
) => {
  const home = await createTestTempDirectory(prefix);
  const [destination] = skillDestinations(home, [], {}, platform);
  if (destination === undefined) throw new Error("Shared skill root missing");
  const manifest = join(destination.path, "SKILL.md");
  await mkdir(dirname(manifest), { recursive: true });
  await writeFile(manifest, contents);
  return { home, manifest };
};

it("cancels Hopper installation waiting for a retained setup cleanup retry", async () => {
  const { home, manifest } = await createSkillManifest(
    "rea-setup-hopper-cleanup-",
    "linux",
    "stale managed skill\n",
  );
  const cleanup = phaseGate();
  let closeAttempts = 0;
  openMock.mockImplementation(async (...args) => {
    const handle = await actualFs.open(...args);
    if (String(args[0]) !== manifest) return handle;
    const nativeClose = handle.close.bind(handle);
    vi.spyOn(handle, "close").mockImplementation(async () => {
      closeAttempts++;
      if (closeAttempts <= 2)
        throw new Error("test holds the skill handle open");
      await cleanup.hold();
      await nativeClose();
    });
    return handle;
  });
  const host = systemSetupHost(
    createDoctorHostFixture({ platform: "linux", homeDirectory: home }),
    { HOME: home },
  );
  let installing: Promise<unknown> | undefined;
  try {
    const retained = await host.skillNeedsInstall([]).then(
      () => undefined,
      (cause: unknown) => cause,
    );
    expect(retained).toBeInstanceOf(RegularFileCleanupFailure);
    const controller = new AbortController();
    const reason = new Error("cancel hopper install during retained cleanup");
    installing = host.installHopper(false, controller.signal);
    await cleanup.reached(installing, "retained setup cleanup retry");
    controller.abort(reason);
    const settled = await Promise.race([
      installing.then(
        () => ({ kind: "fulfilled" as const }),
        (cause: unknown) => ({ kind: "rejected" as const, cause }),
      ),
      (async () => {
        await setImmediate();
        await setImmediate();
        return { kind: "pending" as const };
      })(),
    ]);
    expect(settled).toMatchObject({ kind: "rejected" });
    if (settled.kind !== "rejected")
      throw new Error(
        "Hopper installation did not cancel while setup cleanup was retrying",
      );
    expect(settled.cause).toBeInstanceOf(AnalysisCancelledError);
    expect(settled.cause).toMatchObject({ operation: "setup" });
    expect((settled.cause as AnalysisCancelledError).cause).toBe(reason);
    expect(installLinuxHopper).not.toHaveBeenCalled();
    vi.mocked(installLinuxHopper).mockResolvedValue({
      status: "installed",
      launcherPath: "/fixture/hopper",
    });
    cleanup.release();
    expect(await host.installHopper(false)).toEqual({
      status: "installed",
      launcherPath: "/fixture/hopper",
    });
    expect(installLinuxHopper).toHaveBeenCalledTimes(1);
    expect(await host.close?.()).toBeUndefined();
  } finally {
    cleanup.release();
    await installing?.catch(() => undefined);
    await host.close?.();
  }
});
