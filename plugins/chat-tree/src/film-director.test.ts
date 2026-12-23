import { describe, expect, it } from "vitest";
import { currentAssistantIsRendered } from "./film-director.js";

describe("影片正文就绪", () => {
  it("接受多个行内公式之间的短正文，仍要求所有正文出现", () => {
    const expected = String.raw`其中 \(z\) 是输入的表示，\(h_t\) 是当前内部状态，\(F_\theta\) 是每轮复用的更新模块。`;
    const visible = String.raw`其中 zzz 是输入的表示，hth_tht 是当前内部状态，FθF_\thetaFθ 是每轮复用的更新模块。`;
    expect(currentAssistantIsRendered(visible, expected)).toBe(true);
    expect(currentAssistantIsRendered("其中 zzz 是输入的表示，hth_tht 是当前内部状态，", expected)).toBe(false);
  });

  it("识别独立公式中规范化后的转义星号", () => {
    const formula = String.raw`h_Y-h^\* \leq \rho^{Y-X}(h_X-h^\*)`;
    expect(currentAssistantIsRendered(String.raw`h_Y-h^* \leq \rho^{Y-X}(h_X-h^*)`, formula)).toBe(true);
  });

  it("不会因前一段已出现而放行尚未生成的后一段", () => {
    expect(currentAssistantIsRendered("这是上一段回复。", "这是上一段回复。\n\n这一段还有必须等到的最终解释。")).toBe(false);
  });

  it("接受引用块的最新正文，缺失正文仍不放行", () => {
    const expected = "> 根据当前候选解，修正一部分错误。";
    expect(currentAssistantIsRendered("根据当前候选解，修正一部分错误。", expected)).toBe(true);
    expect(currentAssistantIsRendered("根据当前候选解，", expected)).toBe(false);
  });

  it("接受表格文本边界被布局合并", () => {
    expect(currentAssistantIsRendered("模型参数A12", "| 模型 | 参数 |\n| --- | --- |\n| A | 12 |")).toBe(true);
  });
});
