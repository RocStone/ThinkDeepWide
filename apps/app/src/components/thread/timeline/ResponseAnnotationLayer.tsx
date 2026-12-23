import {
  createContext,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useAtomValue, useSetAtom } from "jotai";
import { selectAtom } from "jotai/utils";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import { usePortalScopeProps } from "@/lib/portal-scope";
import { useAppLocale } from "@/lib/app-locale";
import { appMessage } from "@/lib/app-i18n";
import {
  anchorTextQuote,
  annotationsForMessage,
  applyResponseAnnotationHighlight,
  attachResponseAnnotationBadge,
  removeResponseAnnotation,
  responseAnnotationsAtom,
  unwrapResponseAnnotationMarks,
  updateResponseAnnotationComment,
  type ResponseAnnotation,
  type TextQuote,
} from "@/lib/response-annotations";

export const PendingResponseAnnotationContext = createContext<{
  messageId: string;
  quote: TextQuote;
} | null>(null);

interface PaintAnnotation {
  id: string;
  index: number;
  quote: TextQuote;
}

interface AnnotationPaintProjection {
  annotations: readonly PaintAnnotation[];
  threadAnnotationCount: number;
}

function sameTextQuote(first: TextQuote, second: TextQuote): boolean {
  return (
    first.exact === second.exact &&
    first.prefix === second.prefix &&
    first.suffix === second.suffix
  );
}

function sameMessageAnnotations(
  first: readonly ResponseAnnotation[],
  second: readonly ResponseAnnotation[],
): boolean {
  return (
    first.length === second.length &&
    first.every((annotation, index) => annotation === second[index])
  );
}

function samePaintProjection(
  first: AnnotationPaintProjection,
  second: AnnotationPaintProjection,
): boolean {
  return (
    first.threadAnnotationCount === second.threadAnnotationCount &&
    first.annotations.length === second.annotations.length &&
    first.annotations.every(
      (annotation, index) =>
        annotation.id === second.annotations[index]?.id &&
        annotation.index === second.annotations[index]?.index &&
        sameTextQuote(annotation.quote, second.annotations[index]!.quote),
    )
  );
}

export function ResponseAnnotationLayer({
  messageId,
  threadId,
}: {
  messageId: string;
  threadId: string;
}) {
  const hostRef = useRef<HTMLSpanElement>(null);
  const pending = useContext(PendingResponseAnnotationContext);
  const pendingQuote =
    pending?.messageId === messageId ? pending.quote : null;
  const messageAnnotationsAtom = useMemo(
    () =>
      selectAtom(
        responseAnnotationsAtom,
        (annotations) =>
          annotationsForMessage(annotations, { messageId, threadId }),
        sameMessageAnnotations,
      ),
    [messageId, threadId],
  );
  const paintProjectionAtom = useMemo(
    () =>
      selectAtom(
        responseAnnotationsAtom,
        (annotations): AnnotationPaintProjection => {
          let threadAnnotationCount = 0;
          const messageAnnotations: PaintAnnotation[] = [];
          for (const annotation of annotations) {
            if (annotation.threadId !== threadId) continue;
            threadAnnotationCount += 1;
            if (annotation.messageId !== messageId) continue;
            messageAnnotations.push({
              id: annotation.id,
              index: threadAnnotationCount,
              quote: annotation.quote,
            });
          }
          return { annotations: messageAnnotations, threadAnnotationCount };
        },
        samePaintProjection,
      ),
    [messageId, threadId],
  );
  const messageAnnotations = useAtomValue(messageAnnotationsAtom);
  const paintProjection = useAtomValue(paintProjectionAtom);
  const setAnnotations = useSetAtom(responseAnnotationsAtom);
  const locale = useAppLocale();
  const portalScopeProps = usePortalScopeProps();
  const [openId, setOpenId] = useState<string | null>(null);
  const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null);
  const openAnnotation = useMemo(
    () => messageAnnotations.find((item) => item.id === openId) ?? null,
    [messageAnnotations, openId],
  );
  const painted = useMemo(
    () => [
      ...paintProjection.annotations.map((annotation) => ({
        ...annotation,
        badge: true,
      })),
      ...(pendingQuote === null
        ? []
        : [
            {
              id: "pending",
              index: paintProjection.threadAnnotationCount + 1,
              quote: pendingQuote,
              badge: false,
            },
          ]),
    ],
    [paintProjection, pendingQuote],
  );

  useLayoutEffect(() => {
    const root = hostRef.current?.parentElement;
    if (root === null || root === undefined) return;
    unwrapResponseAnnotationMarks(root);
    const badges: HTMLButtonElement[] = [];
    for (const item of [...painted].reverse()) {
      const range = anchorTextQuote(root, item.quote);
      if (range === null) continue;
      const hosts = applyResponseAnnotationHighlight(root, range, item.id);
      if (!item.badge) continue;
      const badge = attachResponseAnnotationBadge(hosts, {
        id: item.id,
        index: item.index,
      });
      if (badge !== null) badges.push(badge);
    }
    const onBadgeClick = (event: Event) => {
      const target = event.currentTarget;
      if (!(target instanceof HTMLButtonElement)) return;
      event.preventDefault();
      event.stopPropagation();
      const id = target.getAttribute("data-annotation-id");
      if (id === null) return;
      setAnchorRect(target.getBoundingClientRect());
      setOpenId(id);
    };
    for (const badge of badges) {
      badge.addEventListener("pointerdown", onBadgeClick);
      badge.addEventListener("click", onBadgeClick);
    }
    return () => {
      for (const badge of badges) {
        badge.removeEventListener("pointerdown", onBadgeClick);
        badge.removeEventListener("click", onBadgeClick);
      }
      unwrapResponseAnnotationMarks(root);
    };
  }, [painted]);

  const virtualAnchor = useMemo(
    () => ({
      getBoundingClientRect: () =>
        anchorRect ?? new DOMRect(0, 0, 0, 0),
    }),
    [anchorRect],
  );
  const virtualAnchorRef = useRef(virtualAnchor);
  virtualAnchorRef.current = virtualAnchor;

  return (
    <>
      <span ref={hostRef} hidden data-response-annotation-layer="" />
      {openAnnotation === null || anchorRect === null ? null : (
      <PopoverPrimitive.Root
        open
        onOpenChange={(next) => {
          if (!next) setOpenId(null);
        }}
      >
        <PopoverPrimitive.Anchor virtualRef={virtualAnchorRef} />
        <PopoverPrimitive.Portal>
          <PopoverPrimitive.Content
            {...portalScopeProps}
            side="top"
            align="center"
            sideOffset={6}
            collisionPadding={8}
            className="z-50 flex w-[min(20rem,calc(100vw-1.5rem))] flex-col gap-1 rounded-md border bg-popover p-1 text-popover-foreground shadow-md outline-none"
            onCloseAutoFocus={(event) => event.preventDefault()}
          >
            <AnnotationCommentField
              comment={openAnnotation.comment}
              label={appMessage(locale, "responseAnnotationComment")}
              onCommentChange={(comment) => {
                setAnnotations((current) =>
                  updateResponseAnnotationComment(
                    current,
                    openAnnotation.id,
                    comment,
                  ),
                );
              }}
            />
            <button
              type="button"
              className="inline-flex h-7 shrink-0 items-center rounded px-2 text-xs text-foreground hover:bg-surface-recessed"
              onClick={() => {
                setAnnotations((current) =>
                  removeResponseAnnotation(current, openAnnotation.id),
                );
                setOpenId(null);
              }}
            >
              {appMessage(locale, "responseAnnotationDelete")}
            </button>
          </PopoverPrimitive.Content>
        </PopoverPrimitive.Portal>
      </PopoverPrimitive.Root>
      )}
    </>
  );
}

const ANNOTATION_COMMENT_MAX_HEIGHT_PX = 192;

function AnnotationCommentField({
  comment,
  label,
  onCommentChange,
}: {
  comment: string;
  label: string;
  onCommentChange: (comment: string) => void;
}) {
  const fieldRef = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => {
    const field = fieldRef.current;
    if (field === null) return;
    field.style.height = "0px";
    field.style.height = `${Math.min(field.scrollHeight, ANNOTATION_COMMENT_MAX_HEIGHT_PX)}px`;
  }, [comment]);

  return (
    <textarea
      ref={fieldRef}
      aria-label={label}
      className="max-h-48 min-h-8 w-full resize-none overflow-y-auto rounded bg-transparent px-2 py-1.5 text-xs leading-5 text-foreground outline-none placeholder:text-muted-foreground"
      onChange={(event) => onCommentChange(event.currentTarget.value)}
      placeholder={label}
      rows={1}
      value={comment}
    />
  );
}
