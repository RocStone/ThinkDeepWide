// @vitest-environment jsdom

import { afterEach, describe, expect, it } from "vitest";
import {
  getRemoteWorkspacePathValidationMessage,
  parseRemoteWorkspacePaths,
  readRecentRemoteWorkspacePaths,
  recordRecentRemoteWorkspacePaths,
} from "./remote-workspace-paths";

afterEach(() => {
  window.localStorage.clear();
});

describe("remote workspace paths", () => {
  it("parses pasted paths without expanding host-relative home paths", () => {
    expect(
      parseRemoteWorkspacePaths(
        " /srv/one/ \n~/work/two, /srv/three;~/work/two ",
      ),
    ).toEqual(["/srv/one", "~/work/two", "/srv/three"]);
    expect(getRemoteWorkspacePathValidationMessage("~/work/two")).toBeNull();
  });

  it("keeps recent paths scoped to the Host and moves a repeat to the front", () => {
    recordRecentRemoteWorkspacePaths("host_remote", ["/srv/one", "~/work/two"]);
    recordRecentRemoteWorkspacePaths("host_remote", ["/srv/one"]);
    recordRecentRemoteWorkspacePaths("host_other", ["/home/other"]);

    expect(readRecentRemoteWorkspacePaths("host_remote")).toEqual([
      "/srv/one",
      "~/work/two",
    ]);
    expect(readRecentRemoteWorkspacePaths("host_other")).toEqual([
      "/home/other",
    ]);
  });
});
