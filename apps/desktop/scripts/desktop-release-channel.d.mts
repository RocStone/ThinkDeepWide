export type DesktopReleaseChannel = "latest" | "nightly";
export type DesktopBuildPlatform = "macos" | "linux" | "windows";

export interface DesktopUpdateMetadataFileNames {
  windows: "latest.yml" | "nightly.yml";
  linux: "latest-linux.yml" | "nightly-linux.yml";
  macos: "latest-mac.yml" | "nightly-mac.yml";
}

export interface DesktopReleaseConfig {
  appId: "com.thinkdeepwide.app" | "com.thinkdeepwide.app.nightly";
  applicationName: "ThinkDeepWide" | "ThinkDeepWide Nightly";
  artifactName: string;
  iconFileName: "thinkdeepwide/icon-1024.png";
  linuxExecutableName: "thinkdeepwide" | "thinkdeepwide-nightly";
  macIconPath: "assets/thinkdeepwide/ThinkDeepWide.icns";
  releaseTag: "desktop-latest" | "desktop-nightly";
  updateMetadataFileNames: DesktopUpdateMetadataFileNames;
}

export function resolveDesktopReleaseChannel(
  env: NodeJS.ProcessEnv,
): DesktopReleaseChannel;

export function resolveDesktopBuildPlatform(
  nodePlatform: string,
): DesktopBuildPlatform;

export function createDesktopReleaseConfig(
  channel: DesktopReleaseChannel,
): DesktopReleaseConfig;

export function createDesktopUpdateReleaseBaseUrl(
  releaseTag: DesktopReleaseConfig["releaseTag"],
): string;

export interface DesktopPublishConfig {
  provider: "github";
  owner: "RocStone";
  repo: "ThinkDeepWide";
  channel: DesktopReleaseChannel;
  private: false;
  releaseType: "release" | "prerelease";
}
export function createDesktopPublishConfig(
  channel: DesktopReleaseChannel,
): DesktopPublishConfig;
