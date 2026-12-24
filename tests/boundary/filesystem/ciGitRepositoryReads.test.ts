import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, it } from "vitest";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import {
  executeWorkflowFixture,
  workflowGit,
} from "../../support/workflowGit.js";

it("reads repeated batches from one revision with a single tree listing", async () => {
  const root = await createTestTempDirectory("rea-git-tree-cache-");
  await workflowGit(root, ["init", "-q", "--template="]);
  const paths = Array.from({ length: 33 }, (_, index) => `file-${index}.ts`);
  await Promise.all(
    paths.map((path) =>
      writeFile(join(root, path), "export const value = 1;\n"),
    ),
  );
  await workflowGit(root, ["add", "."]);
  await workflowGit(root, ["commit", "-qm", "fixture"]);
  const trace = join(root, "git-trace.log");
  await executeWorkflowFixture(
    process.execPath,
    [
      "--input-type=module",
      "--eval",
      `import { gitRepository } from ${JSON.stringify(pathToFileURL(resolve("scripts/ci/git-repository.mjs")).href)};
const repository = gitRepository(${JSON.stringify(root)});
const paths = ${JSON.stringify(paths)};
const first = repository.readFiles("HEAD", paths);
const second = repository.readFiles("HEAD", paths);
if (first.size !== paths.length || second.get(paths[0]) !== first.get(paths[0])) process.exit(1);`,
    ],
    { cwd: root, env: { ...process.env, GIT_TRACE: trace } },
  );
  const calls = await readFile(trace, "utf8");
  expect(calls.match(/built-in: git ls-tree -rz HEAD/gu)).toHaveLength(1);
});
