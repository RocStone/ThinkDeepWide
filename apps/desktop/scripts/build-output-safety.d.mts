export function resolveBuildOutputDirectory(
  packageRoot: string,
  config: { directories?: { output?: string } },
  args: string[],
): string;
export function assertBuildOutputUnused(
  outputDirectory: string,
  processes: string[],
): void;
export function readBuildProcesses(platform?: string): string[];
