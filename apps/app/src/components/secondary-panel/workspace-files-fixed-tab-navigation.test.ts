import { describe, expect, it, vi } from "vitest";
import { openAppFixedTabFromDestinations } from "@/lib/app-fixed-tab-navigation";
import {
  createWorkspaceFilesFixedTabDestination,
  WORKSPACE_FILES_FIXED_TAB_REFERENCE,
} from "./workspace-files-fixed-tab-navigation";

describe("createWorkspaceFilesFixedTabDestination", () => {
  it("opens the Files chrome tab and rejects extra targets", () => {
    const open = vi.fn();
    const destination = createWorkspaceFilesFixedTabDestination(open);

    expect(
      openAppFixedTabFromDestinations([destination], {
        surface: { kind: "current" },
        tab: WORKSPACE_FILES_FIXED_TAB_REFERENCE,
      }),
    ).toBe(true);
    expect(open).toHaveBeenCalledOnce();
    expect(destination.open({ kind: "file", path: "src/app.tsx" })).toBe(false);
    expect(open).toHaveBeenCalledOnce();
  });
});
