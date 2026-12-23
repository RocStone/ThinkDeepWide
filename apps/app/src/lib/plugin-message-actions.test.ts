import { describe, expect, it } from "vitest";
import {
  pluginMessageActionMatchesRole,
  pluginMessageActionMatchesSurface,
} from "./plugin-message-actions";

describe("plugin message action surfaces", () => {
  it("treats omitted surfaces as both the message row and the selection menu", () => {
    expect(pluginMessageActionMatchesSurface({}, "message")).toBe(true);
    expect(pluginMessageActionMatchesSurface({}, "selection")).toBe(true);
  });

  it("keeps message-only complete-response actions off the selection menu", () => {
    expect(
      pluginMessageActionMatchesSurface(
        { experimental_surfaces: ["message"] },
        "selection",
      ),
    ).toBe(false);
    expect(
      pluginMessageActionMatchesSurface(
        { experimental_surfaces: ["message"] },
        "message",
      ),
    ).toBe(true);
  });

  it("limits assistant-only actions to assistant messages", () => {
    expect(
      pluginMessageActionMatchesRole(
        { experimental_roles: ["assistant"] },
        "user",
      ),
    ).toBe(false);
    expect(
      pluginMessageActionMatchesRole(
        { experimental_roles: ["assistant"] },
        "assistant",
      ),
    ).toBe(true);
  });
});
