type IpcSend<Message> = (
  message: Message,
  callback: (error: Error | null) => void,
) => boolean;

function isExpectedShutdownIpcError(error: Error): boolean {
  const code =
    "code" in error && typeof error.code === "string" ? error.code : undefined;
  return (
    code === "EPIPE" ||
    code === "ERR_IPC_CHANNEL_CLOSED" ||
    code === "ERR_IPC_DISCONNECTED"
  );
}

/**
 * Send one IPC message while allowing the peer to disappear between a connected
 * check and the kernel write. That close race is expected during watcher
 * shutdown; every other send failure remains observable to the owning process.
 */
export function sendIpcMessage<Message>(args: {
  connected: boolean;
  message: Message;
  send: IpcSend<Message>;
  reportUnexpectedError: (error: Error) => void;
}): void {
  if (!args.connected) {
    return;
  }
  try {
    args.send(args.message, (error) => {
      if (error !== null && !isExpectedShutdownIpcError(error)) {
        args.reportUnexpectedError(error);
      }
    });
  } catch (error: unknown) {
    if (error instanceof Error && isExpectedShutdownIpcError(error)) {
      return;
    }
    args.reportUnexpectedError(
      error instanceof Error ? error : new Error(String(error)),
    );
  }
}
