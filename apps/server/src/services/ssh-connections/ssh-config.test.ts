import { describe, expect, it } from "vitest";
import {
  isSshConfigHostAlias,
  parseSshConfigHostAliases,
} from "./ssh-config.js";

describe("parseSshConfigHostAliases", () => {
  it("collects concrete Host names and skips globs", () => {
    expect(
      parseSshConfigHostAliases(`
Host dev-box gpu-node
  HostName example.invalid
Host *
  User nobody
# Host ignored
Host laptop
  HostName 10.0.0.1
`),
    ).toEqual(["dev-box", "gpu-node", "laptop"]);
  });

  it("rejects glob aliases", () => {
    expect(isSshConfigHostAlias("dev-box")).toBe(true);
    expect(isSshConfigHostAlias("dev-*")).toBe(false);
    expect(isSshConfigHostAlias("")).toBe(false);
  });
});
