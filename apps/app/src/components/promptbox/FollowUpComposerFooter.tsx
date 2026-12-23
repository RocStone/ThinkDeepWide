import { useLayoutEffect, useRef, type ReactNode } from "react";

/** Keep the live controls mounted while fitting their ordered visibility groups. */
export function FollowUpComposerFooter({
  environment,
  percentages,
  controls,
}: {
  environment: ReactNode;
  percentages: ReactNode;
  controls: ReactNode;
}) {
  const footerRef = useRef<HTMLDivElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const footer = footerRef.current;
    const row = rowRef.current;
    if (!footer || !row) return;
    let disposed = false;
    const fit = () => {
      if (disposed || footer.clientWidth === 0) return;
      const style = getComputedStyle(footer);
      const available =
        footer.clientWidth -
        parseFloat(style.paddingLeft) -
        parseFloat(style.paddingRight);
      // Measure the actual mounted content at each priority, including labels
      // that were hidden before widening. No duplicate interactive controls.
      for (let stage = 0; stage <= 4; stage++) {
        footer.dataset.footerStage = String(stage);
        if (
          stage === 0 &&
          [...row.children].every(
            (group) => group.getBoundingClientRect().width === 0,
          )
        ) {
          footer.dataset.footerStage = "4";
          break;
        }
        if (stage === 4) break;
        if (row.getBoundingClientRect().width <= available + 0.5) {
          if (
            stage === 3 &&
            row
              .querySelector("[data-composer-footer-percentages]")
              ?.getBoundingClientRect().width === 0
          ) {
            footer.dataset.footerStage = "4";
          }
          break;
        }
      }
    };
    fit();
    const resize = new ResizeObserver(fit);
    resize.observe(footer);
    resize.observe(row);
    const content = new MutationObserver(fit);
    content.observe(row, {
      childList: true,
      characterData: true,
      subtree: true,
    });
    void document.fonts?.ready.then(fit);
    return () => {
      disposed = true;
      resize.disconnect();
      content.disconnect();
    };
  }, []);

  return (
    <div
      ref={footerRef}
      data-follow-up-composer-footer=""
      className="mt-1 min-w-0 select-none pl-[15px] pr-3.5"
    >
      <div ref={rowRef} data-composer-footer-row="">
        <div data-composer-footer-environment="">{environment}</div>
        <div data-composer-footer-percentages="">{percentages}</div>
        <div data-composer-footer-controls="">{controls}</div>
      </div>
    </div>
  );
}
