// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useEffect } from "react";
import {
  Link,
  MemoryRouter,
  Route,
  Routes,
  useLocation,
} from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import { isGlobalSettingsPath } from "@/lib/route-paths";
import {
  KeepAliveRouteLayers,
  locationFromRoutePath,
  useKeepAliveBackgroundLocation,
} from "./keep-alive-route-layers";

afterEach(cleanup);

describe("locationFromRoutePath", () => {
  it("parses pathname, search, and hash", () => {
    expect(
      locationFromRoutePath(
        "/projects/proj_one/threads/thr_one?message=12#event-12",
        "loc-key",
      ),
    ).toEqual({
      hash: "#event-12",
      key: "loc-key",
      pathname: "/projects/proj_one/threads/thr_one",
      search: "?message=12",
      state: null,
    });
  });

  it("defaults an empty path to root", () => {
    expect(locationFromRoutePath("", "default")).toEqual({
      hash: "",
      key: "default",
      pathname: "/",
      search: "",
      state: null,
    });
  });
});

describe("KeepAliveRouteLayers", () => {
  it("keeps both layers mounted while toggling visibility", () => {
    const mounts = { settings: 0, workspace: 0 };

    function Workspace() {
      useEffect(() => {
        mounts.workspace += 1;
      }, []);
      return <div>Workspace</div>;
    }

    function Settings() {
      useEffect(() => {
        mounts.settings += 1;
      }, []);
      return <div>Settings</div>;
    }

    function Shell({ open }: { open: boolean }) {
      return (
        <KeepAliveRouteLayers
          settingsOpen={open}
          settings={<Settings />}
          workspace={<Workspace />}
        />
      );
    }

    const view = render(<Shell open={false} />);
    expect(mounts.workspace).toBe(1);
    expect(mounts.settings).toBe(1);
    expect(
      screen.getByTestId("workspace-layer").getAttribute("aria-hidden"),
    ).toBe("false");
    expect(
      screen.getByTestId("settings-layer").getAttribute("aria-hidden"),
    ).toBe("true");

    view.rerender(<Shell open={true} />);
    expect(mounts.workspace).toBe(1);
    expect(mounts.settings).toBe(1);
    expect(
      screen.getByTestId("workspace-layer").getAttribute("aria-hidden"),
    ).toBe("true");
    expect(
      screen.getByTestId("settings-layer").getAttribute("aria-hidden"),
    ).toBe("false");

    view.rerender(<Shell open={false} />);
    expect(mounts.workspace).toBe(1);
    expect(mounts.settings).toBe(1);
  });
});

describe("settings overlay keep-alive", () => {
  it("does not remount the workspace route when opening and closing Settings", () => {
    const mounts = { count: 0 };

    function WorkspaceProbe() {
      const location = useLocation();
      useEffect(() => {
        mounts.count += 1;
      }, []);
      return (
        <div data-testid="workspace-path">
          {location.pathname}
          {location.search}
          {location.hash}
        </div>
      );
    }

    function OverlayApp() {
      const location = useLocation();
      const settingsOpen = isGlobalSettingsPath(location.pathname);
      const workspaceLocation = useKeepAliveBackgroundLocation(
        settingsOpen,
        location,
        "/",
      );
      return (
        <>
          <KeepAliveRouteLayers
            settingsOpen={settingsOpen}
            settings={
              <Routes>
                <Route
                  path="/settings"
                  element={<div data-testid="settings">Settings</div>}
                />
                <Route
                  path="/settings/*"
                  element={<div data-testid="settings">Settings</div>}
                />
              </Routes>
            }
            workspace={
              <Routes location={workspaceLocation}>
                <Route
                  path="/projects/:projectId/threads/:threadId"
                  element={<WorkspaceProbe />}
                />
                <Route path="/" element={<WorkspaceProbe />} />
              </Routes>
            }
          />
          <Link to="/settings">Open settings</Link>
          <Link to="/projects/proj_one/threads/thr_one?message=12#event-12">
            Back
          </Link>
        </>
      );
    }

    render(
      <MemoryRouter
        initialEntries={[
          "/projects/proj_one/threads/thr_one?message=12#event-12",
        ]}
      >
        <OverlayApp />
      </MemoryRouter>,
    );

    expect(screen.getByTestId("workspace-path").textContent).toBe(
      "/projects/proj_one/threads/thr_one?message=12#event-12",
    );
    expect(mounts.count).toBe(1);

    fireEvent.click(screen.getByRole("link", { name: "Open settings" }));
    expect(screen.getByTestId("settings").textContent).toBe("Settings");
    expect(screen.getByTestId("workspace-path").textContent).toBe(
      "/projects/proj_one/threads/thr_one?message=12#event-12",
    );
    expect(mounts.count).toBe(1);

    fireEvent.click(screen.getByRole("link", { name: "Back" }));
    expect(screen.getByTestId("workspace-path").textContent).toBe(
      "/projects/proj_one/threads/thr_one?message=12#event-12",
    );
    expect(mounts.count).toBe(1);
  });
});
