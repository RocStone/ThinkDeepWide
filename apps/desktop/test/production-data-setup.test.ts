import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { prepareProductionDataDirectory } from "../src/production-data-setup.js";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

async function createScenario() {
  const root = await mkdtemp(join(tmpdir(), "thinkdeepwide-production-data-"));
  temporaryDirectories.push(root);
  const productLegacyDir = join(root, ".thinkdeepwide-legacy");
  const officialDir = join(root, ".bb");
  const targetDir = join(root, ".thinkdeepwide");
  await mkdir(productLegacyDir, { recursive: true });
  await mkdir(officialDir, { recursive: true });
  await writeFile(join(productLegacyDir, "bb.db"), "product");
  await writeFile(join(officialDir, "bb.db"), "official");
  return { productLegacyDir, officialDir, targetDir };
}

describe("prepareProductionDataDirectory", () => {
  it("selects product legacy data before official bb data", async () => {
    const { productLegacyDir, officialDir, targetDir } = await createScenario();
    let selectedSourceDir: string | null = null;

    await prepareProductionDataDirectory({
      sourceDir: officialDir,
      legacySourceDirs: [productLegacyDir],
      targetDir,
      choose: async (_failure, sourceDir) => {
        selectedSourceDir = sourceDir;
        return "blank";
      },
    });

    expect(selectedSourceDir).toBe(productLegacyDir);
  });
});
