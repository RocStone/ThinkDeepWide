export const BUNDLED_ENGINE_PROVIDER_IDS = ["codex", "grok"] as const;

export function isBundledEngineProvider(providerId: string): boolean {
  return (BUNDLED_ENGINE_PROVIDER_IDS as readonly string[]).includes(
    providerId,
  );
}
