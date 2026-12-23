import { join } from "node:path";
import {
  BB_NIGHTLY_DATA_DIR_NAME,
  BB_NIGHTLY_SERVER_PORT,
  BB_NIGHTLY_HOST_DAEMON_PORT,
} from "@bb/config/runtime";

/** User-visible name for the source-dev Desktop and the macOS launcher. */
export const DESKTOP_APP_DISPLAY_NAME = "ThinkDeepWide Dev";

export function configurePackagedChannelRuntime(args: {
  isPackaged: boolean;
  channel: "latest" | "nightly";
  homeDir: string;
  env: NodeJS.ProcessEnv;
}): void {
  if (!args.isPackaged) return;
  if (args.channel === "latest") {
    return;
  }
  args.env.BB_DATA_DIR ||= join(args.homeDir, BB_NIGHTLY_DATA_DIR_NAME);
  args.env.BB_SERVER_PORT ||= String(BB_NIGHTLY_SERVER_PORT);
  args.env.BB_HOST_DAEMON_PORT ||= String(BB_NIGHTLY_HOST_DAEMON_PORT);
}
