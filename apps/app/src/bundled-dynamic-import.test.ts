import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { pathToFileURL } from "node:url";
import { build } from "vite";
import { expect, it } from "vitest";
import { sharedViteConfig } from "../vite.config";

it("preserves named panel exports when a lazy chunk imports an initial module", async () => {
  const root = await mkdtemp(join(tmpdir(), "tdw-dynamic-panel-"));
  try {
    await writeFile(
      join(root, "main.js"),
      `import { value } from './panel.js';
       globalThis.tdwPanelValue = value;
       globalThis.tdwLoadPanel = () => import('./loader.js').then(m => m.load());`,
    );
    await writeFile(
      join(root, "loader.js"),
      `let pending; export const load = () => pending ??= import('./panel.js');`,
    );
    await writeFile(
      join(root, "panel.js"),
      `export const value = '${"fixture".repeat(3000)}';
       export function Panel() { return 'panel rendered'; }`,
    );
    const outDir = join(root, "dist");
    await build({
      configFile: false,
      root,
      logLevel: "silent",
      build: {
        ...sharedViteConfig.build,
        outDir,
        minify: true,
        rolldownOptions: {
          ...sharedViteConfig.build.rolldownOptions,
          input: join(root, "main.js"),
          output: {
            entryFileNames: "main.mjs",
            chunkFileNames: "[name].mjs",
            ...sharedViteConfig.build.rolldownOptions.output,
          },
        },
      },
    });
    const { stdout } = await promisify(execFile)(process.execPath, [
      "--input-type=module",
      "-e",
      `import ${JSON.stringify(pathToFileURL(join(outDir, "main.mjs")).href)};
       const loaded = await globalThis.tdwLoadPanel();
       console.log(loaded.Panel());`,
    ]);
    expect(stdout.trim()).toBe("panel rendered");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
