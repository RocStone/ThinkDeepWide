import { existsSync } from "node:fs";
import { join } from "node:path";
import { migrateProductionData } from "./production-data-migration.js";

/** Paths are explicit so the same startup flow can be tested without changing HOME. */
export async function prepareProductionDataDirectory(args: {
  legacySourceDirs?: readonly string[];
  sourceDir: string;
  targetDir: string;
  choose: (
    failure: string | null,
    sourceDir: string,
  ) => Promise<"import" | "blank" | "cancel">;
}): Promise<boolean> {
  if (existsSync(args.targetDir)) {
    return true;
  }

  const sourceDir = [...(args.legacySourceDirs ?? []), args.sourceDir].find(
    (candidate) => existsSync(join(candidate, "bb.db")),
  );
  if (sourceDir === undefined) return true;

  let failure: string | null = null;
  for (;;) {
    const choice = await args.choose(failure, sourceDir);
    if (choice === "cancel") return false;
    if (choice === "blank") return true;
    try {
      await migrateProductionData({
        sourceDir,
        targetDir: args.targetDir,
      });
      return true;
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
    }
  }
}
