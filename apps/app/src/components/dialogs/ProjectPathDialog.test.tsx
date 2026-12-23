// @vitest-environment jsdom

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { makeHost as host } from "@bb/test-helpers/domain-fixtures";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ProjectPathDialog } from "./ProjectPathDialog";

const hostDaemon = vi.hoisted(() => ({ localDaemonHostId: "host_atum" }));
const preflightWorkspacePaths = vi.hoisted(() =>
  vi.fn(async ({ paths }: { paths: readonly string[] }) => ({
    entries: paths.map((inputPath) => ({
      inputPath,
      ok: true as const,
      path: inputPath.startsWith("~/")
        ? `/home/deploy/${inputPath.slice(2)}`
        : inputPath,
    })),
  })),
);

vi.mock("@/lib/sdk", () => ({
  sdk: { hosts: { preflightWorkspacePaths } },
}));

vi.mock("@/hooks/useHostDaemon", () => ({
  useHostDaemon: () => ({
    isLocalDaemonHost: (hostId: string | null) =>
      hostId === hostDaemon.localDaemonHostId,
  }),
}));

vi.mock("@/components/dialogs/RemotePathBrowser", () => ({
  RemotePathBrowser: ({
    hostId,
    allowCreateFolder,
    onDirectoryChange,
  }: {
    hostId: string;
    allowCreateFolder: boolean;
    onDirectoryChange: (directory: string) => void;
  }) => (
    <button
      type="button"
      data-allow-create-folder={String(allowCreateFolder)}
      onClick={() =>
        onDirectoryChange(
          hostId === "host_kunst"
            ? "/Users/amadad/projects/reachy_mini"
            : hostId === "host_long"
              ? `/home/deploy/repos/${"long-project-name-".repeat(20)}`
              : "/home/deploy/repos/givecare",
        )
      }
    >
      Choose folder on {hostId}
    </button>
  ),
}));

const atum = host({ id: "host_atum", name: "atum" });
const kunst = host({ id: "host_kunst", name: "Kunst" });
const offline = host({
  id: "host_offline",
  name: "Offline Mac",
  status: "disconnected",
});
const offlineKunst = host({ ...kunst, status: "disconnected" });

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  window.localStorage.clear();
});

describe("ProjectPathDialog machine selection", () => {
  it("cancels inside the app without submitting the selected folder", () => {
    const onOpenChange = vi.fn();
    const onSubmit = vi.fn();
    render(
      <ProjectPathDialog
        target={{ kind: "create", allowedHostIds: [atum.id] }}
        platform="darwin"
        hostId={atum.id}
        hostName={atum.name}
        hosts={[atum]}
        onOpenChange={onOpenChange}
        onSubmit={onSubmit}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Choose folder on host_atum" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Cancel" }),
    );
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("switches to a connected remote machine and submits the chosen folder", async () => {
    const onSubmit = vi.fn();
    render(
      <ProjectPathDialog
        target={{ kind: "create" }}
        platform="linux"
        hostId={atum.id}
        hostName={atum.name}
        hosts={[atum, kunst, offline]}
        onOpenChange={vi.fn()}
        onSubmit={onSubmit}
      />,
    );

    const trigger = screen.getByRole("button", { name: "Machine" });
    expect(trigger.textContent).toContain("atum");
    expect(
      screen
        .getByRole("button", { name: "Choose folder on host_atum" })
        .getAttribute("data-allow-create-folder"),
    ).toBe("true");

    fireEvent.pointerDown(trigger, { button: 0 });
    expect(
      screen
        .getByRole("menuitem", { name: /Offline Mac/u })
        .getAttribute("aria-disabled"),
    ).toBe("true");

    fireEvent.click(screen.getByRole("menuitem", { name: /Kunst/u }));
    fireEvent.click(
      screen.getByRole("button", { name: "Choose folder on host_kunst" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Add project" }));

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith(
        { kind: "create" },
        "/Users/amadad/projects/reachy_mini",
        "host_kunst",
      );
    });
  });

  it("preserves the direct single-machine folder flow", () => {
    const onSubmit = vi.fn();
    render(
      <ProjectPathDialog
        target={{ kind: "create" }}
        platform="linux"
        hostId={atum.id}
        hostName={atum.name}
        hosts={[atum]}
        onOpenChange={vi.fn()}
        onSubmit={onSubmit}
      />,
    );

    expect(screen.queryByRole("button", { name: "Machine" })).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "Choose folder on host_atum" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Add project" }));

    expect(onSubmit).toHaveBeenCalledWith(
      { kind: "create" },
      "/home/deploy/repos/givecare",
      "host_atum",
    );
  });

  it("opens a remote-only create on the non-local machine", () => {
    render(
      <ProjectPathDialog
        target={{
          kind: "create",
          remote: true,
          allowedHostIds: [kunst.id],
        }}
        platform="linux"
        hostId={atum.id}
        hostName={atum.name}
        hosts={[atum, kunst]}
        onOpenChange={vi.fn()}
        onSubmit={vi.fn()}
      />,
    );

    expect(
      screen.getByRole("dialog", { name: "New remote project" }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Machine" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Choose folder on host_atum" }),
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: "Choose folder on host_kunst" }),
    ).toBeTruthy();
  });

  it("keeps a local-limited create titled Add project", () => {
    render(
      <ProjectPathDialog
        target={{ kind: "create", allowedHostIds: [atum.id] }}
        platform="linux"
        hostId={atum.id}
        hostName={atum.name}
        hosts={[atum, kunst]}
        onOpenChange={vi.fn()}
        onSubmit={vi.fn()}
      />,
    );

    expect(screen.getByRole("dialog", { name: "Add project" })).toBeTruthy();
    expect(
      screen.queryByRole("dialog", { name: "New remote project" }),
    ).toBeNull();
  });

  it("opens New remote project with SSH copy when no remote host exists", () => {
    render(
      <ProjectPathDialog
        target={{ kind: "create", remote: true, allowedHostIds: [] }}
        platform="linux"
        hostId={atum.id}
        hostName={atum.name}
        hosts={[atum]}
        onOpenChange={vi.fn()}
        onSubmit={vi.fn()}
      />,
    );

    expect(
      screen.getByRole("dialog", { name: "New remote project" }),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Connect a remote machine from Settings → Machines, then choose its folder.",
      ),
    ).toBeTruthy();
    expect(
      screen
        .getByRole("button", { name: "Add project" })
        .hasAttribute("disabled"),
    ).toBe(true);
    expect(
      screen.queryByRole("button", { name: "Choose folder on host_atum" }),
    ).toBeNull();
  });

  it("does not browse an offline remote host during remote create", () => {
    render(
      <ProjectPathDialog
        target={{
          kind: "create",
          remote: true,
          allowedHostIds: [offlineKunst.id],
        }}
        platform="linux"
        hostId={atum.id}
        hostName={atum.name}
        hosts={[atum, offlineKunst]}
        onOpenChange={vi.fn()}
        onSubmit={vi.fn()}
      />,
    );

    expect(
      screen.getByText(
        "No remote machine is online. Reconnect it from Settings → Machines, then try again.",
      ),
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Choose folder on host_kunst" }),
    ).toBeNull();
  });

  it("blocks submission when every listed machine is offline", () => {
    const onSubmit = vi.fn();
    render(
      <ProjectPathDialog
        target={{ kind: "create" }}
        platform="linux"
        hostId={null}
        hostName={null}
        hosts={[offline, offlineKunst]}
        onOpenChange={vi.fn()}
        onSubmit={onSubmit}
      />,
    );

    expect(screen.queryByLabelText("Project path")).toBeNull();
    expect(
      screen
        .getByRole("button", { name: "Add project" })
        .hasAttribute("disabled"),
    ).toBe(true);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("keeps the dialog open and shows a create error", async () => {
    const onSubmit = vi.fn(() =>
      Promise.reject(new Error("Host daemon did not accept that folder.")),
    );
    render(
      <ProjectPathDialog
        target={{
          kind: "create",
          remote: true,
          allowedHostIds: [kunst.id],
        }}
        platform="linux"
        hostId={atum.id}
        hostName={atum.name}
        hosts={[atum, kunst]}
        onOpenChange={vi.fn()}
        onSubmit={onSubmit}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Choose folder on host_kunst" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Add project" }));

    expect(
      await screen.findByText("Host daemon did not accept that folder."),
    ).toBeTruthy();
    expect(
      screen.getByRole("dialog", { name: "New remote project" }),
    ).toBeTruthy();
    expect(
      screen
        .getByRole("button", { name: "Add project" })
        .hasAttribute("disabled"),
    ).toBe(false);
  });

  it("shows Adding while a create is in flight", () => {
    render(
      <ProjectPathDialog
        target={{
          kind: "create",
          remote: true,
          allowedHostIds: [kunst.id],
        }}
        pending
        platform="linux"
        hostId={atum.id}
        hostName={atum.name}
        hosts={[atum, kunst]}
        onOpenChange={vi.fn()}
        onSubmit={vi.fn()}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Choose folder on host_kunst" }),
    );
    expect(
      screen
        .getByRole("button", { name: "Adding..." })
        .hasAttribute("disabled"),
    ).toBe(true);
  });

  it("does not submit when cancelled after choosing a folder", () => {
    const onSubmit = vi.fn();
    const onOpenChange = vi.fn();
    render(
      <ProjectPathDialog
        target={{ kind: "create" }}
        platform="linux"
        hostId={kunst.id}
        hostName={kunst.name}
        onOpenChange={onOpenChange}
        onSubmit={onSubmit}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Choose folder on host_kunst" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Close" }));

    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
