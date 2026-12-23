import { describe, expect, it } from "vitest";

import { pluginCliCall } from "../src/plugin-cli.js";

describe("pluginCliCall", () => {
  it("uses the product CLI for short plugin commands", () => {
    expect(pluginCliCall("connect", "connect")).toBe("tdw connect");
  });

  it("uses the product CLI plugin runner for reserved names", () => {
    expect(pluginCliCall("example", "thread")).toBe("tdw plugin run example");
  });
});
