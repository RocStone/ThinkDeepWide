type BuildEnvironment = { TDW_JAVASCRIPT_BUILD_PROFILE?: string };
export function resolveJavaScriptBuildProfile(
  env?: BuildEnvironment,
): "release" | "development";
export function javaScriptBuildOptions(env?: BuildEnvironment): {
  minify: boolean;
  sourcemap: boolean;
  legalComments: "eof";
};
export function writeJavaScriptBuildManifest(
  path: string,
  env?: BuildEnvironment,
): Promise<void>;
export function assertReleaseJavaScriptBuilds(paths: string[]): Promise<void>;
