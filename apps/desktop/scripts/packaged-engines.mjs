import { access, open, readFile } from "node:fs/promises";
import { constants } from "node:fs";
import { basename, dirname, join } from "node:path";
import { createHash } from "node:crypto";
import { discoverModifiedEnginePaths } from "@bb/config/engine-paths";

export async function readNativeBinaryTarget(binaryPath) {
  const file = await open(binaryPath, "r");
  try {
    const header = Buffer.alloc(64);
    const { bytesRead } = await file.read(header, 0, header.length, 0);
    if (bytesRead < 20)
      throw new Error(`Invalid native executable: ${binaryPath}`);
    if (header.readUInt32LE(0) === 0xfeedfacf) {
      const cpu = header.readUInt32LE(4);
      return {
        platform: "darwin",
        arch:
          cpu === 0x100000c ? "arm64" : cpu === 0x1000007 ? "x64" : "unknown",
      };
    }
    if (header.subarray(0, 4).equals(Buffer.from([0x7f, 0x45, 0x4c, 0x46]))) {
      const cpu =
        header[5] === 1 ? header.readUInt16LE(18) : header.readUInt16BE(18);
      return {
        platform: "linux",
        arch: cpu === 183 ? "arm64" : cpu === 62 ? "x64" : "unknown",
      };
    }
    if (header.readUInt16LE(0) === 0x5a4d && bytesRead === 64) {
      const pe = Buffer.alloc(6);
      await file.read(pe, 0, pe.length, header.readUInt32LE(60));
      if (pe.readUInt32LE(0) === 0x4550) {
        const cpu = pe.readUInt16LE(4);
        return {
          platform: "win32",
          arch: cpu === 0xaa64 ? "arm64" : cpu === 0x8664 ? "x64" : "unknown",
        };
      }
    }
    throw new Error(`Unsupported native executable: ${binaryPath}`);
  } finally {
    await file.close();
  }
}

export function desktopEngineBuildTarget(args, host = process) {
  const platforms = [
    ["--mac", "darwin"],
    ["--linux", "linux"],
    ["--win", "win32"],
  ]
    .filter(([flag]) => args.includes(flag))
    .map(([, platform]) => platform);
  const architectures = ["arm64", "x64", "ia32", "universal"].filter((arch) =>
    args.includes(`--${arch}`),
  );
  if (
    platforms.length > 1 ||
    architectures.length > 1 ||
    architectures.some((arch) => !["arm64", "x64"].includes(arch))
  ) {
    throw new Error(
      "Package one supported platform and architecture at a time so Engine artifacts can be verified.",
    );
  }
  return {
    platform: platforms[0] ?? host.platform,
    arch: architectures[0] ?? host.arch,
  };
}

export async function resolveOptionalPackagedEngineResources(args) {
  try {
    return await resolvePackagedEngineResources(args);
  } catch (error) {
    if (args.env?.TDW_REQUIRE_BUNDLED_ENGINES?.trim() === "1") {
      throw error;
    }
    if (
      error instanceof Error &&
      (error.message.includes("requires built Codex and Grok Engines") ||
        error.code === "ENOENT")
    ) {
      return null;
    }
    throw error;
  }
}

export async function resolvePackagedEngineResources({
  repoRoot,
  env,
  platform,
  arch,
}) {
  const paths = discoverModifiedEnginePaths({ repoRoot, env, platform });
  if (!paths.BB_CODEX_APP_SERVER_PATH || !paths.BB_GROK_CLI_PATH) {
    throw new Error(
      "ThinkDeepWide requires built Codex and Grok Engines to bundle them. Build the sibling Engine repositories or set BB_CODEX_APP_SERVER_PATH and BB_GROK_CLI_PATH before packaging.",
    );
  }
  const suffix = platform === "win32" ? ".exe" : "";
  const files = [
    {
      name: `codex-app-server${suffix}`,
      source: paths.BB_CODEX_APP_SERVER_PATH,
    },
    {
      name: `codex-code-mode-host${suffix}`,
      source: join(
        dirname(paths.BB_CODEX_APP_SERVER_PATH),
        `codex-code-mode-host${suffix}`,
      ),
    },
    { name: `xai-grok-pager${suffix}`, source: paths.BB_GROK_CLI_PATH },
  ];
  const manifest = [];
  for (const file of files) {
    await access(
      file.source,
      platform === "win32" ? constants.F_OK : constants.X_OK,
    );
    const target = await readNativeBinaryTarget(file.source);
    if (target.platform !== platform || target.arch !== arch) {
      throw new Error(
        `${file.name} is ${target.platform}-${target.arch}; packaging requires ${platform}-${arch}.`,
      );
    }
    const content = await readFile(file.source);
    manifest.push({
      name: file.name,
      platform,
      arch,
      size: content.length,
      sha256BeforeSigning: createHash("sha256").update(content).digest("hex"),
    });
  }
  return {
    resources: files.map((file) => ({
      from: file.source,
      to: `engines/${file.name}`,
    })),
    manifest,
  };
}

// A matching architecture alone cannot establish the Code Mode protocol version.
// Pin the package to the same reviewed artifacts as the Engine compatibility gate.
export function verifyPackagedEngineProvenance(manifest, { codex, grok }) {
  const records = [
    ...[codex.artifact, ...(codex.remote_artifacts ?? [])].map((record) => ({
      ...record,
      name: basename(record.binary),
      version: record.version,
      modifiedCommit: record.modified_commit ?? codex.engine.modified_commit,
    })),
    ...(codex.companions ?? [])
      .filter(
        (record) => record.upstream_commit === codex.engine.upstream_commit,
      )
      .map((record) => ({
        ...record,
        name: basename(record.binary),
        version: codex.artifact.version,
      })),
    ...[grok.artifact, ...(grok.remote_artifacts ?? [])].map((record) => ({
      ...record,
      name: basename(record.binary),
      version: record.version,
      modifiedCommit: record.modified_commit ?? grok.engine.modified_commit,
    })),
  ];
  return manifest.map((entry) => {
    const record = records.find(
      (candidate) =>
        candidate.name === entry.name &&
        candidate.sha256 === entry.sha256BeforeSigning,
    );
    if (record === undefined) {
      throw new Error(
        `${entry.name} does not match the reviewed Engine build manifests. Build and record the matching Engine and companion artifacts before packaging.`,
      );
    }
    return {
      ...entry,
      version: record.version,
      ...(record.modifiedCommit
        ? { modifiedCommit: record.modifiedCommit }
        : {}),
    };
  });
}
