import { execFile } from "node:child_process";
import { createRequire } from "node:module";
import { promisify } from "node:util";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const desktopDirectory = process.cwd();
const scriptPath = join(
  desktopDirectory,
  "scripts/audit-release-javascript.mjs",
);
const desktopRequire = createRequire(join(desktopDirectory, "package.json"));
const builderRequire = createRequire(
  desktopRequire.resolve("electron-builder"),
);
const appBuilderRequire = createRequire(
  builderRequire.resolve("app-builder-lib"),
);
const asar = appBuilderRequire("@electron/asar") as {
  createPackage(sourceDirectory: string, archivePath: string): Promise<void>;
  extractFile(archivePath: string, filePath: string): Buffer;
  listPackage(archivePath: string): string[];
};
const execFileAsync = promisify(execFile);

interface AuditReport {
  appPath: string;
  buildProfiles: Array<{ path: string; valid: boolean }>;
  javascript: {
    bbApp: {
      fileCount: number;
      sourceMappingURL: {
        commentCount: number;
        fileCount: number;
        totalBytes: number;
      };
    };
    desktop: {
      fileCount: number;
      sourceMappingURL: {
        commentCount: number;
        fileCount: number;
        totalBytes: number;
      };
    };
    thirdParty: {
      sourceMappingURL: {
        commentCount: number;
        fileCount: number;
        totalBytes: number;
      };
    };
  };
  legalComments: {
    commentCount: number;
    fileCount: number;
    totalBytes: number;
  };
  licenses: {
    byKind: Record<string, { fileCount: number; totalBytes: number }>;
    required: Array<{ valid: boolean }>;
  };
  problems: Record<string, Array<{ path: string; sha256?: string }>>;
  summary: {
    appAsarUnpacked: { present: boolean; fileCount: number };
    sourceMaps: { fileCount: number };
  };
  ok: boolean;
}

interface FixtureOptions {
  brokenLicense?: boolean;
  brokenProfile?: boolean;
  includeOwnSourceMap?: boolean;
  includeResidue?: boolean;
  omitHostProfile?: boolean;
}

const temporaryDirectories: string[] = [];
const engineLicenseFiles = [
  [
    "dist/licenses/codex-LICENSE.txt",
    "assets/licenses/codex-LICENSE-f9341187e.txt",
  ],
  [
    "dist/licenses/codex-NOTICE.txt",
    "assets/licenses/codex-NOTICE-f9341187e.txt",
  ],
  [
    "dist/licenses/grok-LICENSE.txt",
    "assets/licenses/grok-LICENSE-c3461b24.txt",
  ],
  [
    "dist/licenses/grok-THIRD-PARTY-NOTICES.txt",
    "assets/licenses/grok-THIRD-PARTY-NOTICES-c3461b24.txt",
  ],
] as const;

async function writeFixtureFile(
  root: string,
  relativePath: string,
  content: string | Uint8Array,
) {
  const path = join(root, relativePath);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content);
}

async function createFixture(options: FixtureOptions = {}) {
  const temporaryDirectory = await mkdtemp(
    join(tmpdir(), "bb-release-js-audit-"),
  );
  temporaryDirectories.push(temporaryDirectory);
  const appPath = join(temporaryDirectory, "Fixture.app");
  const resourcesPath = join(appPath, "Contents/Resources");
  const archiveSource = join(temporaryDirectory, "asar-source");
  const unpackedPath = join(resourcesPath, "app.asar.unpacked");
  await mkdir(resourcesPath, { recursive: true });

  const profile = JSON.stringify(
    {
      version: 1,
      profile: options.brokenProfile ? "development" : "release",
      minify: !options.brokenProfile,
      sourcemap: Boolean(options.brokenProfile),
      legalComments: "eof",
    },
    null,
    2,
  );
  const profilePaths = [
    "dist/javascript-build-profile.json",
    "node_modules/bb-app/dist/javascript-build-profile.json",
    "node_modules/bb-app/server/dist/javascript-build-profile.json",
  ];
  if (!options.omitHostProfile) {
    profilePaths.push(
      "node_modules/bb-app/host-daemon/dist/javascript-build-profile.json",
    );
  }
  for (const profilePath of profilePaths) {
    await writeFixtureFile(archiveSource, profilePath, `${profile}\n`);
  }

  const license = options.brokenLicense
    ? "MIT License\nThis fixture intentionally omits the upstream copyright marker.\n"
    : "MIT License\n\nCopyright (c) 2026 Michael Yong\n";
  await writeFixtureFile(
    archiveSource,
    "dist/licenses/bb-LICENSE.txt",
    license,
  );
  await writeFixtureFile(
    archiveSource,
    "node_modules/bb-app/dist/licenses/bb-LICENSE.txt",
    license,
  );
  for (const [target, source] of engineLicenseFiles) {
    await writeFixtureFile(
      archiveSource,
      target,
      await readFile(join(desktopDirectory, source)),
    );
  }

  await writeFixtureFile(
    archiveSource,
    "dist/main.js",
    [
      "/*! desktop legal comment */",
      'const literal = "//# sourceMappingURL=literal-string";',
      'const pattern = /["`]/;',
      'const template = `${"//# sourceMappingURL=template-string"}`;',
      options.includeOwnSourceMap
        ? "export const main = true;\n//# sourceMappingURL=main.js.map\n"
        : "export const main = true;\n",
    ].join("\n"),
  );
  await writeFixtureFile(
    archiveSource,
    "node_modules/bb-app/dist/app.js",
    "/*! bb-app legal comment */\nexport const app = true;\n",
  );
  await writeFixtureFile(
    archiveSource,
    "node_modules/bb-app/app/dist/builtin-plugin.js",
    "export const builtin = true;\n",
  );
  await writeFixtureFile(
    archiveSource,
    "node_modules/bb-app/server/dist/server.js",
    "export const server = true;\n",
  );
  await writeFixtureFile(
    archiveSource,
    "node_modules/bb-app/host-daemon/dist/host.js",
    "export const host = true;\n",
  );
  await writeFixtureFile(
    archiveSource,
    "node_modules/bb-app/host-daemon/dist/tdw",
    "#!/usr/bin/env node\nexport const cli = true;\n",
  );
  await writeFixtureFile(
    archiveSource,
    "node_modules/third-party/index.js",
    "module.exports = true;\n//# sourceMappingURL=third-party.js.map\n",
  );
  await writeFixtureFile(
    archiveSource,
    "node_modules/third-party/string.js",
    'const text = "//# sourceMappingURL=not-a-comment";\n',
  );
  await writeFixtureFile(
    archiveSource,
    "node_modules/native-addon/LICENSE.txt",
    "Native dependency license\n",
  );

  if (options.includeResidue) {
    await writeFixtureFile(
      archiveSource,
      "dist/orphan.js.map",
      '{"sources":["private-source-secret.ts"]}\n',
    );
    await writeFixtureFile(
      archiveSource,
      "node_modules/@bb/private/src/index.ts",
      'const privateSourceSecret = "PRIVATE_SOURCE_SENTINEL";\n',
    );
    await writeFixtureFile(
      archiveSource,
      "node_modules/bb-app/src/internal.ts",
      "export const privateAppSource = true;\n",
    );
    await writeFixtureFile(
      archiveSource,
      "auth.json",
      '{"secret":"CREDENTIAL_SENTINEL"}\n',
    );
  }

  await asar.createPackage(archiveSource, join(resourcesPath, "app.asar"));
  await mkdir(unpackedPath, { recursive: true });
  await writeFixtureFile(
    unpackedPath,
    "node_modules/native-addon/NOTICE",
    "Native dependency notice\n",
  );
  if (options.includeResidue) {
    await writeFixtureFile(
      unpackedPath,
      "node_modules/native-addon/orphan.js.map",
      "source map\n",
    );
    await writeFixtureFile(
      unpackedPath,
      ".env.production",
      "API_TOKEN=CREDENTIAL_SENTINEL\n",
    );
    await writeFixtureFile(
      unpackedPath,
      ".turbo/verification.log",
      "VERIFICATION_LOG_SENTINEL\n",
    );
    await writeFixtureFile(
      unpackedPath,
      "roc-verification/report.log",
      "VERIFICATION_LOG_SENTINEL\n",
    );
    await writeFixtureFile(
      unpackedPath,
      "device.bin",
      "DEVICE_SECRET_SENTINEL\n",
    );
  }
  return { appPath, temporaryDirectory };
}

async function importAudit() {
  return (await import(pathToFileURL(scriptPath).href)) as {
    auditReleaseJavaScript(appPath: string): Promise<AuditReport>;
  };
}

async function runCli(appPath: string) {
  try {
    const result = await execFileAsync(
      process.execPath,
      [scriptPath, appPath],
      {
        cwd: desktopDirectory,
        encoding: "utf8",
        maxBuffer: 2 * 1024 * 1024,
      },
    );
    return { exitCode: 0, stdout: String(result.stdout) };
  } catch (error) {
    const result = error as { code?: number; stdout?: string | Uint8Array };
    return {
      exitCode: typeof result.code === "number" ? result.code : 1,
      stdout: String(result.stdout ?? ""),
    };
  }
}

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

describe("release JavaScript artifact audit", () => {
  it("audits a clean app.asar and unpacked native dependency", async () => {
    const { appPath } = await createFixture();
    const { auditReleaseJavaScript } = await importAudit();
    const report = await auditReleaseJavaScript(appPath);

    expect(report.ok).toBe(true);
    expect(report.summary.appAsarUnpacked.present).toBe(true);
    expect(report.summary.sourceMaps.fileCount).toBe(0);
    expect(report.javascript.desktop.sourceMappingURL.commentCount).toBe(0);
    expect(report.javascript.bbApp.sourceMappingURL.commentCount).toBe(0);
    expect(report.javascript.thirdParty.sourceMappingURL.commentCount).toBe(1);
    expect(report.javascript.thirdParty.sourceMappingURL.fileCount).toBe(1);
    expect(report.legalComments.commentCount).toBeGreaterThanOrEqual(2);
    expect(report.licenses.byKind.LICENSE.fileCount).toBeGreaterThanOrEqual(5);
    expect(report.licenses.byKind.NOTICE.fileCount).toBe(2);
    const archivePath = join(
      appPath,
      "Contents",
      "Resources",
      "app.asar",
    );
    for (const [target, source] of engineLicenseFiles) {
      expect(asar.listPackage(archivePath)).toContain(`/${target}`);
      expect(asar.extractFile(archivePath, target)).toEqual(
        await readFile(join(desktopDirectory, source)),
      );
    }
    expect(report.licenses.required.every((check) => check.valid)).toBe(true);
    expect(report.buildProfiles).toHaveLength(4);
    expect(report.buildProfiles.every((profile) => profile.valid)).toBe(true);

    const cli = await runCli(appPath);
    expect(cli.exitCode).toBe(0);
    expect(JSON.parse(cli.stdout).ok).toBe(true);
  }, 30_000);

  it("rejects maps, private sources, credentials and verification artifacts in both roots", async () => {
    const { appPath } = await createFixture({ includeResidue: true });
    const { auditReleaseJavaScript } = await importAudit();
    const report = await auditReleaseJavaScript(appPath);
    const serialized = JSON.stringify(report);

    expect(report.ok).toBe(false);
    expect(report.summary.sourceMaps.fileCount).toBe(2);
    expect(report.problems.sourceMaps).toHaveLength(2);
    expect(
      report.problems.privateWorkspaceSources.length,
    ).toBeGreaterThanOrEqual(2);
    expect(report.problems.credentials.length).toBeGreaterThanOrEqual(3);
    expect(report.problems.verificationLogs.length).toBeGreaterThanOrEqual(2);
    for (const problem of [
      ...report.problems.sourceMaps,
      ...report.problems.privateWorkspaceSources,
      ...report.problems.credentials,
      ...report.problems.verificationLogs,
    ]) {
      expect(problem.path).toMatch(/^app\.asar(?:\.unpacked)?:/u);
      expect(problem.sha256).toMatch(/^[a-f0-9]{64}$/u);
    }
    expect(serialized).not.toContain("CREDENTIAL_SENTINEL");
    expect(serialized).not.toContain("PRIVATE_SOURCE_SENTINEL");
    expect(serialized).not.toContain("VERIFICATION_LOG_SENTINEL");
    expect(serialized).not.toContain("third-party/index.js");

    const cli = await runCli(appPath);
    expect(cli.exitCode).toBe(1);
    expect(JSON.parse(cli.stdout).ok).toBe(false);
  }, 30_000);

  it("reports own source maps, non-release or missing profiles, and invalid licenses", async () => {
    const { appPath } = await createFixture({
      brokenLicense: true,
      brokenProfile: true,
      includeOwnSourceMap: true,
      omitHostProfile: true,
    });
    const { auditReleaseJavaScript } = await importAudit();
    const report = await auditReleaseJavaScript(appPath);

    expect(report.ok).toBe(false);
    expect(report.javascript.desktop.sourceMappingURL.commentCount).toBe(1);
    expect(report.problems.ownSourceMappingURL).toHaveLength(1);
    expect(report.problems.ownSourceMappingURL[0]?.path).toContain(
      "dist/main.js",
    );
    expect(report.problems.ownSourceMappingURL[0]?.sha256).toMatch(
      /^[a-f0-9]{64}$/u,
    );
    expect(report.problems.buildProfiles.length).toBeGreaterThanOrEqual(4);
    expect(report.problems.licenses).toHaveLength(2);
    expect(report.licenses.required.every((check) => !check.valid)).toBe(true);
  });

  it("requires an absolute .app path before reading an artifact", async () => {
    const { auditReleaseJavaScript } = await importAudit();

    await expect(
      auditReleaseJavaScript("relative/Fixture.app"),
    ).rejects.toThrow("absolute .app");
    await expect(
      auditReleaseJavaScript(join(tmpdir(), "Fixture")),
    ).rejects.toThrow("point to a .app");
  });
});
