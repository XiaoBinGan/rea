import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, it } from "vitest";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import {
  executeWorkflowFixture,
  workflowGit,
} from "../../support/workflowGit.js";

it("reads 128 blobs without listing the whole tree", async () => {
  const root = await createTestTempDirectory("rea-git-read-files-");
  await workflowGit(root, ["init", "-q", "--template="]);
  const paths: string[] = [];
  await mkdir(join(root, "src"), { recursive: true });
  for (let index = 0; index < 128; index++) {
    const path = `src/file-${index}.ts`;
    paths.push(path);
    await writeFile(join(root, path), `export const value = ${index};\n`);
  }
  await workflowGit(root, ["add", "."]);
  await workflowGit(root, ["commit", "-qm", "fixture"]);
  const head = await workflowGit(root, ["rev-parse", "HEAD"]);
  const trace = join(root, "trace.log");
  const repository = pathToFileURL(
    resolve("scripts/ci/git-repository.mjs"),
  ).href;
  const script = `import { gitRepository } from ${JSON.stringify(repository)};
    const contents = gitRepository(process.cwd()).readFiles(${JSON.stringify(head)}, ${JSON.stringify(paths)});
    process.stdout.write(JSON.stringify(Object.fromEntries(contents)));`;
  const { stdout } = await executeWorkflowFixture(
    process.execPath,
    ["--input-type=module", "-e", script],
    { cwd: root, env: { ...process.env, GIT_TRACE: trace } },
  );
  expect(JSON.parse(stdout)).toEqual(
    Object.fromEntries(
      paths.map((path, index) => [path, `export const value = ${index};\n`]),
    ),
  );
  const calls = await readFile(trace, "utf8");
  expect(calls.match(/git cat-file --batch/gu)).toHaveLength(1);
  expect(calls).not.toContain("git ls-tree");
});
