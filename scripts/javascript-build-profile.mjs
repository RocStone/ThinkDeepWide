import { readFile, writeFile } from "node:fs/promises";

export function resolveJavaScriptBuildProfile(env = process.env) {
  const profile = env.TDW_JAVASCRIPT_BUILD_PROFILE?.trim() || "release";
  if (profile !== "release" && profile !== "development") {
    throw new Error(
      "TDW_JAVASCRIPT_BUILD_PROFILE must be release or development",
    );
  }
  return profile;
}

export function javaScriptBuildOptions(env = process.env) {
  const release = resolveJavaScriptBuildProfile(env) === "release";
  return {
    minify: release,
    sourcemap: !release,
    legalComments: "eof",
  };
}

export async function writeJavaScriptBuildManifest(path, env = process.env) {
  await writeFile(
    path,
    JSON.stringify({
      version: 1,
      profile: resolveJavaScriptBuildProfile(env),
      ...javaScriptBuildOptions(env),
    }) + "\n",
  );
}

export async function assertReleaseJavaScriptBuilds(paths) {
  const expected = {
    version: 1,
    profile: "release",
    ...javaScriptBuildOptions({ TDW_JAVASCRIPT_BUILD_PROFILE: "release" }),
  };
  for (const path of paths) {
    const actual = JSON.parse(await readFile(path, "utf8"));
    if (
      Object.entries(expected).some(([key, value]) => actual?.[key] !== value)
    ) {
      throw new Error(
        `Non-release JavaScript build cannot be packaged: ${path}`,
      );
    }
  }
}
