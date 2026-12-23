import { useState } from "react";
import { atom, useAtom, useSetAtom } from "jotai";
import { atomWithStorage } from "jotai/utils";
import { Button } from "@bb/shared-ui/button";
import { Icon } from "@bb/shared-ui/icon";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@bb/shared-ui/dialog";
import { appMessage, type AppMessageKey } from "@/lib/app-i18n";
import { useAppLocale } from "@/lib/app-locale";
import { createJsonLocalStorage, getLocalStorage } from "@/lib/browser-storage";

export const TUTORIAL_ENABLED = false;

const TUTORIAL_DISMISSED_STORAGE_KEY = "thinkdeepwide.tutorial.dismissed";
const LEGACY_TUTORIAL_DISMISSED_STORAGE_KEY = "thinkdeepwide.tutorial.dismissed.v0";
const tutorialStorage = createJsonLocalStorage<boolean>(
  (value): value is boolean => typeof value === "boolean",
);

function readTutorialDismissed(initialValue: boolean): boolean {
  const storage = getLocalStorage();
  if (!storage) return initialValue;
  for (const key of [
    TUTORIAL_DISMISSED_STORAGE_KEY,
    LEGACY_TUTORIAL_DISMISSED_STORAGE_KEY,
  ]) {
    const storedValue = storage.getItem(key);
    if (storedValue === null) continue;
    try {
      const parsedValue: unknown = JSON.parse(storedValue);
      if (typeof parsedValue === "boolean") return parsedValue;
    } catch {}
  }
  return initialValue;
}

const tutorialDismissedStorage = {
  getItem: (_key: string, initialValue: boolean) =>
    readTutorialDismissed(initialValue),
  setItem: (_key: string, value: boolean) =>
    tutorialStorage.setItem(TUTORIAL_DISMISSED_STORAGE_KEY, value),
  removeItem: (_key: string) => {
    tutorialStorage.removeItem(TUTORIAL_DISMISSED_STORAGE_KEY);
    tutorialStorage.removeItem(LEGACY_TUTORIAL_DISMISSED_STORAGE_KEY);
  },
  subscribe: (
    _key: string,
    callback: (value: boolean) => void,
    initialValue: boolean,
  ) => {
    const unsubscribe = [
      TUTORIAL_DISMISSED_STORAGE_KEY,
      LEGACY_TUTORIAL_DISMISSED_STORAGE_KEY,
    ].map((key) =>
      tutorialStorage.subscribe?.(
        key,
        () => callback(readTutorialDismissed(initialValue)),
        initialValue,
      ),
    );
    return () => unsubscribe.forEach((unsubscribeKey) => unsubscribeKey?.());
  },
};

const tutorialDismissedAtom = atomWithStorage(
  TUTORIAL_DISMISSED_STORAGE_KEY,
  false,
  tutorialDismissedStorage,
  { getOnInit: true },
);
const manuallyOpenedAtom = atom(false);
const tutorialOpenAtom = atom(
  (get) => get(manuallyOpenedAtom) || !get(tutorialDismissedAtom),
  (_get, set, open: boolean) => {
    set(manuallyOpenedAtom, open);
    if (!open) set(tutorialDismissedAtom, true);
  },
);

const steps: {
  title: AppMessageKey;
  description: AppMessageKey;
  heading: AppMessageKey;
  body: AppMessageKey;
  example: AppMessageKey;
}[] = [
  {
    title: "tutorialStep1Title",
    description: "tutorialStep1Description",
    heading: "tutorialStep1Heading",
    body: "tutorialStep1Body",
    example: "tutorialStep1Example",
  },
  {
    title: "tutorialStep2Title",
    description: "tutorialStep2Description",
    heading: "tutorialStep2Heading",
    body: "tutorialStep2Body",
    example: "tutorialStep2Example",
  },
  {
    title: "tutorialStep3Title",
    description: "tutorialStep3Description",
    heading: "tutorialStep3Heading",
    body: "tutorialStep3Body",
    example: "tutorialStep3Example",
  },
];

export function TutorialButton() {
  const locale = useAppLocale();
  const setOpen = useSetAtom(tutorialOpenAtom);
  return (
    <Button
      variant="ghost"
      size="sm"
      data-tutorial-trigger
      className="justify-start gap-2 text-muted-foreground"
      onClick={() => setOpen(true)}
    >
      <Icon name="Explore" className="size-4" />
      {appMessage(locale, "tutorialTitle")}
    </Button>
  );
}

function TutorialSteps({ onClose }: { onClose: () => void }) {
  const locale = useAppLocale();
  const [index, setIndex] = useState(0);
  const step = steps[index]!;
  return (
    <DialogContent
      className="max-w-lg"
      onCloseAutoFocus={(event) => {
        const trigger = Array.from(
          document.querySelectorAll<HTMLButtonElement>(
            "[data-tutorial-trigger]",
          ),
        ).find((button) => button.getClientRects().length > 0);
        if (trigger) {
          event.preventDefault();
          trigger.focus();
        }
      }}
    >
      <DialogHeader>
        <p className="text-xs text-muted-foreground">
          {appMessage(locale, "tutorialTitle")} · {index + 1} / {steps.length}
        </p>
        <DialogTitle>{appMessage(locale, step.title)}</DialogTitle>
        <DialogDescription>
          {appMessage(locale, step.description)}
        </DialogDescription>
      </DialogHeader>
      <div className="space-y-3 py-3" aria-live="polite">
        <h3 className="text-sm font-medium">
          {appMessage(locale, step.heading)}
        </h3>
        <p className="text-sm leading-relaxed text-muted-foreground">
          {appMessage(locale, step.body)}
        </p>
        <p className="rounded-lg bg-muted px-4 py-3 text-sm leading-relaxed">
          {appMessage(locale, step.example)}
        </p>
      </div>
      <DialogFooter className="gap-2">
        <Button variant="ghost" onClick={onClose}>
          {appMessage(locale, "tutorialSkip")}
        </Button>
        {index > 0 && (
          <Button variant="outline" onClick={() => setIndex(index - 1)}>
            {appMessage(locale, "tutorialBack")}
          </Button>
        )}
        <Button
          onClick={() =>
            index === steps.length - 1 ? onClose() : setIndex(index + 1)
          }
        >
          {index === steps.length - 1
            ? appMessage(locale, "tutorialFinish")
            : appMessage(locale, "tutorialNext")}
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}

export function TutorialDialog() {
  const [open, setOpen] = useAtom(tutorialOpenAtom);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {open && <TutorialSteps onClose={() => setOpen(false)} />}
    </Dialog>
  );
}
