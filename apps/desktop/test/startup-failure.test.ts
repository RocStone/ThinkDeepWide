import { expect, it, vi } from "vitest";
import { handleDesktopStartupFailure } from "../src/startup-failure.js";

it.each([[], ["--unrelated"], ["--verbose"]])(
  "keeps ordinary GUI startup errors visible without exiting: %j",
  (...argv) => {
    const exitApplication = vi.fn();
    const showError = vi.fn(async () => {});
    const writeError = vi.fn();
    const error = new Error("startup failed");
    handleDesktopStartupFailure({
      argv,
      error,
      writeError,
      exitApplication,
      showError,
    });
    expect(exitApplication).not.toHaveBeenCalled();
    expect(writeError).toHaveBeenCalledExactlyOnceWith(`${error.stack}\n`);
    expect(showError).toHaveBeenCalledExactlyOnceWith(error.stack);
  },
);
