import { z } from "zod";
import { isValidGitBranchName } from "./git-checkout.js";

/** A concrete product language that a rendered App surface can use. */
export const appLocaleSchema = z.enum(["en", "zh-Hans"]);
export type AppLocale = z.infer<typeof appLocaleSchema>;

/** Product language preference. "system" resolves on each App client. */
export const languagePreferenceSchema = z.enum(["system", "en", "zh-Hans"]);
export type LanguagePreference = z.infer<typeof languagePreferenceSchema>;

export const MANAGED_BRANCH_PREFIX_MAX_LENGTH = 64;

export const LEGACY_MANAGED_BRANCH_PREFIX = "bb/";
export const LEGACY_PRODUCT_MANAGED_BRANCH_PREFIX = "chattree/";

export const DEFAULT_MANAGED_BRANCH_PREFIX = "thinkdeepwide/";

export const managedBranchPrefixSchema = z
  .string()
  .max(MANAGED_BRANCH_PREFIX_MAX_LENGTH)
  .refine((prefix) => isValidGitBranchName(`${prefix}slug-thr_id`), {
    message: "Prefix must start a valid git branch name",
  });

export const appSettingsSchema = z
  .object({
    /** User-facing product language, persisted independently of the browser. */
    language: languagePreferenceSchema,
    showKeyboardHints: z.boolean(),
    steerActiveThreadOnEnter: z.boolean(),
    showUnhandledProviderEvents: z.boolean(),
    providerOrder: z.array(z.string().min(1)),
    defaultProviderId: z.string().min(1).nullable(),
    streamerMode: z.boolean(),
    managedBranchPrefix: managedBranchPrefixSchema,
    /**
     * Authorization to borrow Computer Use from Codex Desktop on the Host.
     * Off by default. Turning it on searches that Host for the signed runtime.
     */
    computerUseEnabled: z.boolean(),
  })
  .strict();
export type AppSettings = z.infer<typeof appSettingsSchema>;

export const defaultAppSettings: AppSettings = {
  language: "system",
  showKeyboardHints: true,
  steerActiveThreadOnEnter: false,
  showUnhandledProviderEvents: false,
  providerOrder: [],
  defaultProviderId: null,
  streamerMode: false,
  managedBranchPrefix: DEFAULT_MANAGED_BRANCH_PREFIX,
  computerUseEnabled: false,
};
