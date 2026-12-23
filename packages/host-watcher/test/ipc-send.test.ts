import { describe, expect, it, vi } from "vitest";
import { sendIpcMessage } from "../src/parcel-subprocess/ipc-send.js";

describe("sendIpcMessage", () => {
  it("does not send once the IPC channel is already disconnected", () => {
    const send = vi.fn();

    sendIpcMessage({
      connected: false,
      message: { kind: "ping" },
      send,
      reportUnexpectedError: vi.fn(),
    });

    expect(send).not.toHaveBeenCalled();
  });

  it.each(["EPIPE", "ERR_IPC_CHANNEL_CLOSED", "ERR_IPC_DISCONNECTED"])(
    "ignores the expected %s shutdown race reported by an in-flight send",
    (code) => {
      const reportUnexpectedError = vi.fn();
      const send = vi.fn(
        (
          _message: { kind: string },
          callback: (error: Error | null) => void,
        ) => {
          const error = Object.assign(new Error("channel closed"), { code });
          callback(error);
          return false;
        },
      );

      sendIpcMessage({
        connected: true,
        message: { kind: "unsubscribe" },
        send,
        reportUnexpectedError,
      });

      expect(reportUnexpectedError).not.toHaveBeenCalled();
    },
  );

  it("reports an unexpected IPC error instead of hiding it", () => {
    const reportUnexpectedError = vi.fn();
    const unexpected = Object.assign(new Error("serialization failed"), {
      code: "ERR_INVALID_ARG_TYPE",
    });
    const send = vi.fn(
      (_message: { kind: string }, callback: (error: Error | null) => void) => {
        callback(unexpected);
        return false;
      },
    );

    sendIpcMessage({
      connected: true,
      message: { kind: "subscribe" },
      send,
      reportUnexpectedError,
    });

    expect(reportUnexpectedError).toHaveBeenCalledWith(unexpected);
  });
});
