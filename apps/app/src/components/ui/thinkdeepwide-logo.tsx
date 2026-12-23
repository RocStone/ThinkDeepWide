import { cn } from "@bb/shared-ui/lib/utils";
import thinkDeepWideLogoUrl from "../../../../../apps/desktop/assets/thinkdeepwide/icon-1024.png";

export function ThinkDeepWideLogo({
  className = "size-4",
}: {
  className?: string;
}) {
  return (
    <img
      src={thinkDeepWideLogoUrl}
      alt=""
      aria-hidden="true"
      className={cn(className, "object-contain")}
    />
  );
}
