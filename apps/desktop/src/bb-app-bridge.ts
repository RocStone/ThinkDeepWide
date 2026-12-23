import {
  claimSharedRuntime,
  releaseSharedRuntimeOnShutdown,
} from "@bb/config/shared-runtime";

async function main(): Promise<void> {
  if (process.env.BB_DESKTOP_SHARED_RUNTIME === "1") {
    const dataDir = process.env.BB_DATA_DIR;
    if (!dataDir)
      throw new Error("Shared desktop runtime requires BB_DATA_DIR");
    const shared = await claimSharedRuntime({
      dataDir,
      serverPort: Number(process.env.BB_SERVER_PORT ?? 38886),
      hostDaemonPort: Number(process.env.BB_HOST_DAEMON_PORT ?? 38887),
      appPort: Number(process.env.BB_SERVER_PORT ?? 38886),
      onIdle() {
        process.kill(process.pid, "SIGTERM");
      },
    });
    if (shared.kind === "owner") {
      releaseSharedRuntimeOnShutdown(shared);
      await import("bb-app/dist/bb-app.js");
    } else {
      shared.close();
    }
  } else {
    await import("bb-app/dist/bb-app.js");
  }
}

void main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
