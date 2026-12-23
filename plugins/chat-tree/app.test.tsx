import { describe, expect, it } from "vitest";
import { loadPluginApp } from "@get-bb/plugin-sdk/testing/app";

const app = await loadPluginApp(() => import("./app"));

describe("chat-tree response actions", () => {
  it("requests the tree through the first accepted signal even while its panel is closed", () => {
    expect(app.threadSecondaryPanels).toEqual([
      expect.objectContaining({
        id: "logical-tree",
        experimental_autoOpenSignal: "first-user-turn-accepted",
      }),
    ]);
  });
  it("registers Rewind only on assistant messages and removes both Fork entries", () => {
    expect(
      app.threadPanelActions
        .filter(
          (action) =>
            action.id === "fork-response-node" ||
            action.id === "rewind-response-node",
        )
        .map((action) => ({
          id: action.id,
          title: action.title,
          icon: action.icon,
        })),
    ).toEqual([
      {
        id: "rewind-response-node",
        title: "Rewind",
        icon: "ArrowTurnBackward",
      },
    ]);

    expect(
      app.messageActions
        .filter(
          (action) =>
            action.id === "fork-from-response-node" ||
            action.id === "rewind-to-response-node",
        )
        .map((action) => ({
          id: action.id,
          title: action.title,
          titleByLocale: action.experimental_titleByLocale,
          surfaces: action.experimental_surfaces,
          roles: action.experimental_roles,
          unavailableLabelByLocale:
            action.experimental_availability
              ?.experimental_unavailableLabelByLocale,
          icon: action.icon,
        })),
    ).toEqual([
      {
        id: "rewind-to-response-node",
        title: "Rewind",
        titleByLocale: { en: "Rewind", "zh-Hans": "回退" },
        surfaces: ["message"],
        roles: ["assistant"],
        unavailableLabelByLocale: {
          en: "This response is not linked to a completed Conversation Tree Node.",
          "zh-Hans": "这条回复尚未关联到已完成的对话树节点。",
        },
        icon: "ArrowTurnBackward",
      },
    ]);
  });
});
