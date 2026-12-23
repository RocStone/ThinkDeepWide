import { useLayoutEffect, useRef } from "react";
import {
  createThreadPanelAutoOpenDispatcher,
  type ThreadPanelAutoOpenTarget,
} from "./thread-panel-auto-open";
import { wsManager } from "./ws";

const dispatcher = createThreadPanelAutoOpenDispatcher();
let subscriberCount = 0;
let unsubscribe: (() => void) | null = null;

export function useThreadPanelAutoOpen(
  target: ThreadPanelAutoOpenTarget,
): void {
  const current = useRef(target);
  useLayoutEffect(() => {
    current.current = target;
  });
  useLayoutEffect(() => {
    const unregister = dispatcher.register(() => current.current);
    if (subscriberCount++ === 0)
      unsubscribe = wsManager.onPluginSignal(dispatcher.receive);
    return () => {
      unregister();
      if (--subscriberCount === 0) {
        unsubscribe?.();
        unsubscribe = null;
      }
    };
  }, []);
}
