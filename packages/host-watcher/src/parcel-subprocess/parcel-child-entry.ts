import fs from "node:fs/promises";
import { realParcelWatcher } from "../real-parcel-watcher.js";
import type { ChildToParentMessage, ParentToChildMessage } from "./messages.js";
import { createParcelChildHandler } from "./parcel-child-handler.js";
import { sendIpcMessage } from "./ipc-send.js";

function sendToParent(message: ChildToParentMessage): void {
  if (!process.send) {
    return;
  }
  sendIpcMessage({
    connected: process.connected,
    message,
    send: (outgoing, callback) => process.send!(outgoing, callback),
    reportUnexpectedError: (error) => {
      throw error;
    },
  });
}

function handlerMessage(message: ChildToParentMessage): void {
  sendToParent(message);
}

const handler = createParcelChildHandler({
  parcel: realParcelWatcher,
  send: handlerMessage,
  listEntries: (dir) => fs.readdir(dir),
});

process.on("message", (message) => {
  handler.handleMessage(message as ParentToChildMessage);
});

process.on("disconnect", () => {
  void handler.dispose().finally(() => process.exit(0));
});

handlerMessage({ kind: "ready" });
