export function resolvePackagedAppBinary(args: {
  executableName: string;
  platform: string;
  productName: string;
  releaseDir: string;
}): Promise<string>;
