import { execFileSync, spawn } from "node:child_process";
import { assertReleaseJavaScriptBuilds } from "../../../scripts/javascript-build-profile.mjs";
import {
  assertBuildOutputUnused,
  readBuildProcesses,
  resolveBuildOutputDirectory,
} from "./build-output-safety.mjs";
import { createRequire } from "node:module";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  desktopEngineBuildTarget,
  resolveOptionalPackagedEngineResources,
} from "./packaged-engines.mjs";
import {
  createDesktopReleaseConfig,
  createDesktopPublishConfig,
  resolveDesktopReleaseChannel,
} from "./desktop-release-channel.mjs";

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const desktopPackageRoot = resolve(scriptDirectory, "..");
const baseConfigPath = resolve(
  desktopPackageRoot,
  "electron-builder.config.json",
);
const generatedConfigPath = resolve(
  desktopPackageRoot,
  ".electron-builder.generated.json",
);
const electronBuilderBin = createRequire(import.meta.url).resolve(
  "electron-builder/cli.js",
);

const localSigning = createRequire(import.meta.url)(
  "./verify-macos-signing.cjs",
);

const codeSigningKeys = ["CSC_LINK", "CSC_KEY_PASSWORD"];
const notarizationKeys = [
  "APPLE_ID",
  "APPLE_APP_SPECIFIC_PASSWORD",
  "APPLE_TEAM_ID",
];
const requiredSigningEnvironmentKeys = [
  ...codeSigningKeys,
  ...notarizationKeys,
];

const printConfigFlag = "--print-config";

function envValueIsSet(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function missingEnvironmentKeys(keys, env) {
  return keys.filter((key) => !envValueIsSet(env[key]));
}

function presentEnvironmentKeys(keys, env) {
  return keys.filter((key) => envValueIsSet(env[key]));
}

function formatEnvironmentKeyList(keys) {
  if (keys.length === 0) {
    return "none";
  }

  return keys.join(", ");
}

function cloneJson(value) {
  return JSON.parse(JSON.stringify(value));
}

function logSigningPlan(signingPlan) {
  if (signingPlan.mode === "disabled") {
    console.log("macOS signing: disabled (unsigned/ad-hoc local build).");
    return;
  }
  console.log(
    `macOS signing: ${signingPlan.identityName ?? "release certificate"}; notarization: ${signingPlan.notarizationEnabled}.`,
  );
}

function createSigningPlan(env, discoverIdentity) {
  const presentSigningKeys = presentEnvironmentKeys(
    requiredSigningEnvironmentKeys,
    env,
  );
  const missingSigningKeys = missingEnvironmentKeys(
    requiredSigningEnvironmentKeys,
    env,
  );
  const hasAnySigningKeys = presentSigningKeys.length > 0;
  const hasAllSigningKeys = missingSigningKeys.length === 0;

  if (hasAnySigningKeys && !hasAllSigningKeys) {
    throw new Error(
      `Incomplete macOS signing/notarization environment. Present: ${formatEnvironmentKeyList(
        presentSigningKeys,
      )}. Missing: ${formatEnvironmentKeyList(
        missingSigningKeys,
      )}. Set all required keys or unset all of them for a keychain-signed local build.`,
    );
  }

  if (hasAllSigningKeys) {
    return {
      mode: "environment",
      identityName: envValueIsSet(env.CSC_NAME)
        ? env.CSC_NAME.trim()
        : undefined,
      notarizationEnabled: true,
    };
  }

  if (env.CSC_IDENTITY_AUTO_DISCOVERY?.trim() === "false") {
    return {
      mode: "disabled",
      identityName: undefined,
      notarizationEnabled: false,
    };
  }
  let identity;
  try {
    identity = localSigning.resolveIdentity({ discover: discoverIdentity });
  } catch (error) {
    if (env.TDW_REQUIRE_MACOS_SIGNING?.trim() === "1") {
      throw error;
    }
    return {
      mode: "disabled",
      identityName: undefined,
      notarizationEnabled: false,
    };
  }
  if (
    envValueIsSet(env.CSC_NAME) &&
    env.CSC_NAME.trim() !== identity.identityHash
  ) {
    throw new Error(
      "Local macOS signing identity is pinned in the local signing configuration; CSC_NAME cannot change it.",
    );
  }
  return {
    mode: "keychain",
    identityName: identity.identityHash,
    notarizationEnabled: false,
  };
}

function resolveElectronBuilderConfig(
  baseConfig,
  env,
  macBuild,
  discoverIdentity,
) {
  const signingPlan = macBuild
    ? createSigningPlan(env, discoverIdentity)
    : { mode: "disabled", identityName: undefined, notarizationEnabled: false };
  const releaseChannel = resolveDesktopReleaseChannel(env);
  const releaseConfig = createDesktopReleaseConfig(releaseChannel);
  const config = cloneJson(baseConfig);
  const mac = {
    ...config.mac,
    icon: releaseConfig.macIconPath,
    notarize: signingPlan.notarizationEnabled,
  };

  if (signingPlan.mode === "disabled") {
    mac.identity = null;
  } else if (signingPlan.identityName) {
    mac.identity = signingPlan.identityName;
  } else {
    // Let electron-builder resolve the identity (CSC_LINK or keychain).
    delete mac.identity;
  }

  config.mac = mac;
  if (macBuild) {
    if (signingPlan.mode === "disabled") {
      config.forceCodeSigning = false;
      config.mac.hardenedRuntime = false;
    } else {
      config.forceCodeSigning = true;
      if (signingPlan.mode === "keychain") {
        config.afterSign = "scripts/verify-macos-signing.cjs";
      }
    }
  }
  config.linux = {
    ...config.linux,
    executableName: releaseConfig.linuxExecutableName,
    icon: "assets/" + releaseConfig.iconFileName,
  };
  config.appId = releaseConfig.appId;
  config.artifactName = releaseConfig.artifactName;
  config.productName = releaseConfig.applicationName;
  config.publish = [createDesktopPublishConfig(releaseChannel)];
  if (macBuild) {
    config.dmg = {
      ...config.dmg,
      background: resolve(desktopPackageRoot, "build/dmg/background.png"),
      window: {
        width: 940,
        height: signingPlan.notarizationEnabled ? 430 : 790,
      },
      iconSize: 80,
      iconTextSize: 14,
      contents: [
        { x: 240, y: 124, type: "file" },
        { x: 700, y: 124, type: "link", path: "/Applications" },
        {
          x: 855,
          y: 124,
          type: "file",
          path: resolve(desktopPackageRoot, "build/dmg/Installation.txt"),
        },
      ],
    };
  }

  return {
    config,
    releaseChannel,
    signingPlan,
  };
}

function createElectronBuilderEnv(signingPlan) {
  const childEnv = {
    ...process.env,
  };

  childEnv.CSC_IDENTITY_AUTO_DISCOVERY =
    signingPlan.mode !== "disabled" && !signingPlan.identityName
      ? "true"
      : "false";

  return childEnv;
}

async function readBaseConfig() {
  const configText = await readFile(baseConfigPath, "utf8");
  return JSON.parse(configText);
}

async function writeGeneratedConfig(config) {
  await writeFile(generatedConfigPath, `${JSON.stringify(config, null, 2)}\n`);
}

async function removeGeneratedConfig() {
  await rm(generatedConfigPath, { force: true });
}

async function runElectronBuilder(args, signingPlan) {
  const child = spawn(
    process.execPath,
    [electronBuilderBin, "--config", generatedConfigPath, ...args],
    {
      cwd: desktopPackageRoot,
      env: createElectronBuilderEnv(signingPlan),
      stdio: "inherit",
    },
  );

  const exitCode = await new Promise((resolveExitCode) => {
    child.on("error", () => {
      resolveExitCode(1);
    });
    child.on("close", resolveExitCode);
  });

  if (typeof exitCode === "number") {
    process.exitCode = exitCode;
    return;
  }

  process.exitCode = 1;
}

async function main() {
  const args = process.argv.slice(2);
  const printConfig = args.includes(printConfigFlag);
  const electronBuilderArgs = args.filter((arg) => arg !== printConfigFlag);
  const baseConfig = await readBaseConfig();
  const { config, signingPlan } = resolveElectronBuilderConfig(
    baseConfig,
    process.env,
    electronBuilderArgs.includes("--mac") ||
      (!electronBuilderArgs.includes("--win") &&
        !electronBuilderArgs.includes("--linux") &&
        process.platform === "darwin"),
    !printConfig,
  );

  if (printConfig) {
    console.log(JSON.stringify(config, null, 2));
    return;
  }

  await assertReleaseJavaScriptBuilds([
    resolve(desktopPackageRoot, "dist/javascript-build-profile.json"),
    ...["dist", "server/dist", "host-daemon/dist"].map((directory) =>
      resolve(
        desktopPackageRoot,
        "../../packages/bb-app",
        directory,
        "javascript-build-profile.json",
      ),
    ),
  ]);

  // Output paths may vary; signing policy must not be overridden on the CLI.
  if (signingPlan.mode === "keychain") {
    const forbidden = electronBuilderArgs.some(
      (arg) =>
        /^(?:--config|-c$)/u.test(arg) ||
        /^-c\.(?!directories\.output(?:=|$))/u.test(arg),
    );
    if (forbidden)
      throw new Error(
        "Local macOS packaging only accepts a directories.output config override.",
      );
  }

  if (signingPlan.mode !== "disabled") {
    execFileSync(
      "/usr/bin/swift",
      [
        resolve(scriptDirectory, "generate-dmg-background.swift"),
        resolve(desktopPackageRoot, "assets/install-guide.json"),
        resolve(desktopPackageRoot, "build/dmg"),
        signingPlan.notarizationEnabled ? "notarized" : "unnotarized",
      ],
      { stdio: "inherit" },
    );
  }

  const outputDirectory = resolveBuildOutputDirectory(
    desktopPackageRoot,
    config,
    electronBuilderArgs,
  );
  assertBuildOutputUnused(outputDirectory, readBuildProcesses());

  const engines = await resolveOptionalPackagedEngineResources({
    repoRoot: resolve(desktopPackageRoot, "../.."),
    env: process.env,
    ...desktopEngineBuildTarget(electronBuilderArgs),
  });
  if (engines !== null) {
    const engineManifestPath = resolve(
      desktopPackageRoot,
      "release",
      "engine-manifest.json",
    );
    await mkdir(dirname(engineManifestPath), { recursive: true });
    await writeFile(
      engineManifestPath,
      `${JSON.stringify(engines.manifest, null, 2)}\n`,
    );
    config.extraResources = [
      ...(config.extraResources ?? []),
      ...engines.resources,
      { from: engineManifestPath, to: "engines/manifest.json" },
    ];
  } else {
    console.log(
      "Bundled engines not found for this target; packaging without bundled engines (external engine discovery via PATH or BB_CODEX_APP_SERVER_PATH / BB_GROK_CLI_PATH).",
    );
  }

  if (
    (electronBuilderArgs.includes("--linux") ||
      electronBuilderArgs.includes("--win")) &&
    !electronBuilderArgs.includes("--mac")
  ) {
    console.log("macOS signing is not applicable for Linux or Windows builds.");
  } else {
    logSigningPlan(signingPlan);
  }
  await mkdir(dirname(generatedConfigPath), { recursive: true });
  await writeGeneratedConfig(config);
  try {
    assertBuildOutputUnused(outputDirectory, readBuildProcesses());
    await runElectronBuilder(electronBuilderArgs, signingPlan);
  } finally {
    await removeGeneratedConfig();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main().catch((error) => {
    if (error instanceof Error) {
      console.error(error.message);
    } else {
      console.error(String(error));
    }

    process.exitCode = 1;
  });
}
