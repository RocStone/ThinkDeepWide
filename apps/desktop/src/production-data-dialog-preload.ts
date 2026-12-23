import { ipcRenderer } from "electron";
import {
  BB_DESKTOP_PRODUCTION_DATA_DIALOG_CHOOSE_CHANNEL,
  PRODUCTION_DATA_DIALOG_CHOICES,
  type ProductionDataDialogChooseRequest,
} from "./production-data-dialog-ipc.js";

export function wireProductionDataDialog(): void {
  function choose(choice: ProductionDataDialogChooseRequest["choice"]): void {
    ipcRenderer.send(BB_DESKTOP_PRODUCTION_DATA_DIALOG_CHOOSE_CHANNEL, {
      choice,
    });
  }

  for (const choice of PRODUCTION_DATA_DIALOG_CHOICES) {
    const button = document.querySelector<HTMLButtonElement>(
      `button[data-choice="${choice}"]`,
    );
    button?.addEventListener("click", () => {
      choose(choice);
    });
  }

  document
    .querySelector<HTMLButtonElement>('button[data-choice="import"]')
    ?.focus();

  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      choose("cancel");
    }
  });
}

window.addEventListener("DOMContentLoaded", wireProductionDataDialog);
