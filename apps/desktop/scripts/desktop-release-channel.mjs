const DESKTOP_RELEASE_CHANNEL_ENV_NAME = "BB_DESKTOP_RELEASE_CHANNEL";

export function resolveDesktopReleaseChannel(env) {
  const rawChannel = env[DESKTOP_RELEASE_CHANNEL_ENV_NAME]?.trim();
  if (rawChannel === undefined || rawChannel.length === 0) {
    return "latest";
  }
  if (rawChannel === "latest" || rawChannel === "nightly") {
    return rawChannel;
  }

  throw new Error(
    `${DESKTOP_RELEASE_CHANNEL_ENV_NAME} must be latest or nightly, got ${rawChannel}.`,
  );
}

export function resolveDesktopBuildPlatform(nodePlatform) {
  if (nodePlatform === "darwin") {
    return "macos";
  }
  if (nodePlatform === "win32") {
    return "windows";
  }
  if (nodePlatform === "linux") {
    return "linux";
  }

  throw new Error(
    `Desktop builds support darwin, linux and win32 only, got ${nodePlatform}.`,
  );
}

export function createDesktopReleaseConfig(channel) {
  if (channel === "nightly") {
    return {
      appId: "com.thinkdeepwide.app.nightly",
      applicationName: "ThinkDeepWide Nightly",
      artifactName: "thinkdeepwide-nightly-${version}-${arch}.${ext}",
      iconFileName: "thinkdeepwide/icon-1024.png",
      // The Linux binary name must differ from stable so both channels can be
      // installed at once without one shadowing the other on PATH.
      linuxExecutableName: "thinkdeepwide-nightly",
      macIconPath: "assets/thinkdeepwide/ThinkDeepWide.icns",
      releaseTag: "desktop-nightly",
      updateMetadataFileNames: {
        linux: "nightly-linux.yml",
        windows: "nightly.yml",
        macos: "nightly-mac.yml",
      },
    };
  }

  return {
    appId: "com.thinkdeepwide.app",
    applicationName: "ThinkDeepWide",
    artifactName: "thinkdeepwide-${version}-${arch}.${ext}",
    iconFileName: "thinkdeepwide/icon-1024.png",
    linuxExecutableName: "thinkdeepwide",
    macIconPath: "assets/thinkdeepwide/ThinkDeepWide.icns",
    releaseTag: "desktop-latest",
    updateMetadataFileNames: {
      linux: "latest-linux.yml",
      windows: "latest.yml",
      macos: "latest-mac.yml",
    },
  };
}

export function createDesktopUpdateReleaseBaseUrl(releaseTag) {
  return releaseTag === "desktop-latest"
    ? "https://github.com/RocStone/ThinkDeepWide/releases/latest/download/"
    : "https://github.com/RocStone/ThinkDeepWide/releases/download/desktop-nightly/";
}

export function createDesktopPublishConfig(channel) {
  return {
    provider: "github",
    owner: "RocStone",
    repo: "ThinkDeepWide",
    channel,
    private: false,
    releaseType: channel === "latest" ? "release" : "prerelease",
  };
}
