import {
  definePluginApp,
  experimental_useAppLocale,
} from "@get-bb/plugin-sdk/app";
import { RewindResponsePanel } from "./src/RewindResponsePanel.js";
import { TreeView } from "./src/TreeView.js";
import { SelectedNodeUsageBanner } from "./src/SelectedNodeUsageBanner.js";
import { treeMessage } from "./src/i18n.js";
import { FIRST_ACCEPTED_CHANNEL } from "./src/first-accepted.js";

function SelectedNodeUsageBannerWithAppLocale() {
  return <SelectedNodeUsageBanner locale={experimental_useAppLocale()} />;
}

export default definePluginApp((app) => {
  // Slot registration metadata is static today. Rendered plugin surfaces use
  // experimental_useAppLocale() and update through the product config channel.
  const locale = "en";
  app.slots.threadPanelAction({
    id: "rewind-response-node",
    title: treeMessage(locale, "rewindToResponse"),
    icon: "ArrowTurnBackward",
    component: RewindResponsePanel,
  });
  app.slots.messageAction({
    id: "rewind-to-response-node",
    title: treeMessage(locale, "rewindToResponse"),
    experimental_titleByLocale: {
      en: treeMessage("en", "rewindToResponse"),
      "zh-Hans": treeMessage("zh-Hans", "rewindToResponse"),
    },
    icon: "ArrowTurnBackward",
    experimental_roles: ["assistant"],
    experimental_surfaces: ["message"],
    experimental_availability: {
      method: "responseActionAvailability",
      input(context) {
        return {
          rootThreadId: context.experimental_rootThreadId,
          sourceTurnId: context.message.turnId,
          sourceThreadId: context.message.threadId,
          sourceSeqEnd: context.message.sourceSeqEnd,
        };
      },
      unavailableLabel: treeMessage(locale, "responseActionUnavailable"),
      experimental_unavailableLabelByLocale: {
        en: treeMessage("en", "responseActionUnavailable"),
        "zh-Hans": treeMessage("zh-Hans", "responseActionUnavailable"),
      },
    },
    run(context) {
      context.openPanel({
        actionId: "rewind-response-node",
        params: {
          action: "rewind",
          operationId: globalThis.crypto.randomUUID(),
          sourceSeqEnd: context.message.sourceSeqEnd,
          sourceThreadId: context.message.threadId,
          sourceTurnId: context.message.turnId,
        },
      });
    },
  });
  app.slots.experimental_threadSecondaryPanel({
    id: "logical-tree",
    title: treeMessage(locale, "tree"),
    experimental_titleByLocale: {
      en: treeMessage("en", "tree"),
      "zh-Hans": treeMessage("zh-Hans", "tree"),
    },
    defaultOpen: true,
    experimental_autoOpenSignal: FIRST_ACCEPTED_CHANNEL,
    component: TreeView,
  });
  app.composer.customize({
    id: "selected-node-usage",
    scopes: ["thread"],
    banners: [
      {
        id: "selected-node-usage",
        chrome: "bare",
        experimental_placement: "below-composer",
        component: SelectedNodeUsageBannerWithAppLocale,
      },
    ],
  });
});
