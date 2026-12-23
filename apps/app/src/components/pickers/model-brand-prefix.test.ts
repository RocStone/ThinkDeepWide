import { describe, expect, it } from "vitest";
import { stripModelBrandPrefix } from "./model-brand-prefix";

describe("stripModelBrandPrefix", () => {
  it("strips the provider's declared brand prefix", () => {
    expect(stripModelBrandPrefix("GPT-5.6", "GPT-")).toBe("5.6");
    expect(stripModelBrandPrefix("Claude Sonnet 4.6", "Claude ")).toBe(
      "Sonnet 4.6",
    );
  });

  it("leaves model names without that prefix unchanged", () => {
    expect(stripModelBrandPrefix("grok-4.5", undefined)).toBe("grok-4.5");
    expect(stripModelBrandPrefix("Composer-2.5", "Cursor ")).toBe(
      "Composer-2.5",
    );
  });
});
