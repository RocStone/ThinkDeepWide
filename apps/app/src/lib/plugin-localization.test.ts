import { describe, expect, it } from "vitest";
import { localizePluginSettingDescriptor } from "./plugin-localization";

describe("plugin setting localization", () => {
  it("selects the product locale copy and keeps English when that locale is missing", () => {
    const descriptor = {
      type: "boolean" as const,
      label: "Hide diagnostics",
      description: "Hide selected Node context.",
      experimental_labelByLocale: {
        en: "Hide diagnostics",
        "zh-Hans": "隐藏诊断信息",
      },
      experimental_descriptionByLocale: {
        en: "Hide selected Node context.",
        "zh-Hans": "隐藏所选节点的上下文。",
      },
    };

    expect(localizePluginSettingDescriptor("zh-Hans", descriptor).label).toBe(
      "隐藏诊断信息",
    );
    expect(
      localizePluginSettingDescriptor("zh-Hans", descriptor).description,
    ).toBe("隐藏所选节点的上下文。");
    expect(localizePluginSettingDescriptor("en", descriptor).label).toBe(
      "Hide diagnostics",
    );
    expect(
      localizePluginSettingDescriptor("zh-Hans", {
        type: "boolean" as const,
        label: "Keep Awake",
      }).label,
    ).toBe("Keep Awake");
  });
});
