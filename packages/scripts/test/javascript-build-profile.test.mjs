import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildNodeEsmEntry } from "../../../scripts/build-utils.mjs";
import {
  assertReleaseJavaScriptBuilds,
  resolveJavaScriptBuildProfile,
} from "../../../scripts/javascript-build-profile.mjs";

describe("JavaScript distribution builds", () => {
  const directories = [];
  afterEach(async () => {
    vi.unstubAllEnvs();
    await Promise.all(
      directories
        .splice(0)
        .map((path) => rm(path, { recursive: true, force: true })),
    );
  });

  async function fixture() {
    const root = await mkdtemp(join(tmpdir(), "tdw-release-build-"));
    directories.push(root);
    await mkdir(join(root, "src"));
    await writeFile(
      join(root, "package.json"),
      JSON.stringify({ type: "module" }),
    );
    await writeFile(
      join(root, "src/lazy.ts"),
      'export const value = "lazy-ready";',
    );
    await writeFile(
      join(root, "src/index.ts"),
      [
        "/*! @license Fixture copyright must survive distribution. */",
        "// INTERNAL_COMMENT_MUST_NOT_SHIP",
        "export function externalRpcName(argumentWithLongName) {",
        '  const internalVariableWithLongName = { "experimental_apiVersion": 1, "handlers": { echo: argumentWithLongName }, "~standard": true };',
        "  return internalVariableWithLongName;",
        "}",
        'export async function loadLazy() { return (await import("./lazy.ts")).value; }',
        'export function standaloneBootstrap() { const longLocalName = "bridge-ready"; return longLocalName; }',
      ].join("\n"),
    );
    return {
      root,
      options: {
        packageRoot: root,
        cleanDist: false,
        entryPoint: join(root, "src/index.ts"),
        outfile: join(root, "dist/index.js"),
        splitting: true,
      },
    };
  }

  it("replaces a development bundle with executable release chunks, retaining wire keys and legal notices", async () => {
    const { root, options } = await fixture();
    vi.stubEnv("TDW_JAVASCRIPT_BUILD_PROFILE", "development");
    await buildNodeEsmEntry(options);
    expect(await readFile(options.outfile, "utf8")).toContain(
      "sourceMappingURL",
    );
    expect(await readFile(`${options.outfile}.map`, "utf8")).toContain(
      "sourcesContent",
    );
    const manifest = join(root, "dist/javascript-build-profile.json");
    await expect(assertReleaseJavaScriptBuilds([manifest])).rejects.toThrow(
      "Non-release",
    );

    vi.stubEnv("TDW_JAVASCRIPT_BUILD_PROFILE", "release");
    await buildNodeEsmEntry(options);
    const entry = await readFile(options.outfile, "utf8");
    const chunkFiles = await readdir(join(root, "dist/index-chunks"));
    const chunks = await Promise.all(
      chunkFiles.map((name) =>
        readFile(join(root, "dist/index-chunks", name), "utf8"),
      ),
    );
    const allCode = [entry, ...chunks].join("\n");
    expect(allCode).not.toContain("sourceMappingURL");
    expect(allCode).not.toContain("INTERNAL_COMMENT_MUST_NOT_SHIP");
    expect(allCode).not.toContain("internalVariableWithLongName");
    expect(allCode).toContain("Fixture copyright must survive distribution");
    expect(chunkFiles.some((name) => name.endsWith(".map"))).toBe(false);
    await expect(readFile(`${options.outfile}.map`)).rejects.toMatchObject({
      code: "ENOENT",
    });
    await expect(
      assertReleaseJavaScriptBuilds([manifest]),
    ).resolves.toBeUndefined();
    const module = await import(pathToFileURL(options.outfile).href);
    expect(module.externalRpcName("payload")).toEqual({
      experimental_apiVersion: 1,
      handlers: { echo: "payload" },
      "~standard": true,
    });
    expect(await module.loadLazy()).toBe("lazy-ready");
    const transportedFunction = new Function(
      `return (${module.standaloneBootstrap.toString()})`,
    )();
    expect(transportedFunction()).toBe("bridge-ready");
  });

  it("rejects source maps in release and unknown profiles before replacing an output", async () => {
    const { options } = await fixture();
    vi.stubEnv("TDW_JAVASCRIPT_BUILD_PROFILE", "release");
    await expect(
      buildNodeEsmEntry({ ...options, sourcemap: true }),
    ).rejects.toThrow("cannot emit source maps");
    expect(() =>
      resolveJavaScriptBuildProfile({ TDW_JAVASCRIPT_BUILD_PROFILE: "relese" }),
    ).toThrow("must be");
  });
});
