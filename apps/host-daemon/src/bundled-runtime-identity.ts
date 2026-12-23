import { resolve } from "node:path";
import {
  bundleRuntimeSchema,
  type BundleRuntime,
} from "@bb/host-daemon-contract";

export type BundledRuntimePaths = Pick<
  BundleRuntime,
  "nodePath" | "daemonPath"
>;

const bundledRuntimeIdentityInputSchema = bundleRuntimeSchema
  .omit({ nodePath: true, daemonPath: true })
  .strict();

function defaultBundledRuntimePaths(): BundledRuntimePaths {
  const entrypointPath = process.argv[1];
  if (entrypointPath === undefined) {
    throw new Error(
      "Bundled runtime identity requires the Host daemon startup script path",
    );
  }

  return {
    nodePath: resolve(process.execPath),
    daemonPath: resolve(entrypointPath),
  };
}

export function readBundledRuntimeIdentity(
  env: NodeJS.ProcessEnv = process.env,
  paths?: BundledRuntimePaths,
): BundleRuntime | undefined {
  const encodedIdentity = env.TDW_HOST_BUNDLE_IDENTITY;
  if (encodedIdentity === undefined) {
    return undefined;
  }

  const identity = bundledRuntimeIdentityInputSchema.parse(
    JSON.parse(encodedIdentity) as unknown,
  );
  return bundleRuntimeSchema.parse({
    ...identity,
    ...(paths ?? defaultBundledRuntimePaths()),
  });
}
