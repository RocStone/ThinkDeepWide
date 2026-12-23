import { useAtomValue } from "jotai";
import { Icon } from "@bb/shared-ui/icon";
import { appMessage } from "@/lib/app-i18n";
import { useAppLocale } from "@/lib/app-locale";
import {
  annotationsForThread,
  responseAnnotationsAtom,
} from "@/lib/response-annotations";

export function ComposerAnnotationChip({ threadId }: { threadId: string }) {
  const locale = useAppLocale();
  const annotations = useAtomValue(responseAnnotationsAtom);
  const count = annotationsForThread(annotations, threadId).length;
  if (count === 0) return null;
  return (
    <div
      className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface-raised px-2 py-0.5 text-xs text-muted-foreground"
      data-composer-annotation-chip=""
    >
      <Icon name="MessageSquare" className="size-3.5" aria-hidden="true" />
      {count === 1
        ? appMessage(locale, "responseAnnotationCountOne")
        : appMessage(locale, "responseAnnotationCountMany", { count })}
    </div>
  );
}
