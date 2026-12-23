import { atomWithStorage } from "jotai/utils";
import { createLocalStorageEnumStorage } from "@/lib/browser-storage";

export const MESSAGE_FONT_SIZE_STORAGE_KEY = "bb.appearance.messageFontSize";

export const MESSAGE_FONT_SIZES = ["default", "medium", "large", "xl"] as const;
export type MessageFontSize = (typeof MESSAGE_FONT_SIZES)[number];

export const MESSAGE_FONT_SIZE_VALUES: Record<MessageFontSize, string> = {
  default: "1rem",
  medium: "1.125rem",
  large: "1.25rem",
  xl: "1.375rem",
};

export const MESSAGE_FONT_SIZE_CSS_VARIABLE = "--bb-message-font-size";

function isMessageFontSize(value: string): value is MessageFontSize {
  return (MESSAGE_FONT_SIZES as readonly string[]).includes(value);
}

export const messageFontSizeAtom = atomWithStorage<MessageFontSize>(
  MESSAGE_FONT_SIZE_STORAGE_KEY,
  "default",
  createLocalStorageEnumStorage(isMessageFontSize),
  { getOnInit: true },
);

export function applyMessageFontSize(size: MessageFontSize): void {
  if (typeof document === "undefined") return;
  document.documentElement.style.setProperty(
    MESSAGE_FONT_SIZE_CSS_VARIABLE,
    MESSAGE_FONT_SIZE_VALUES[size],
  );
}
