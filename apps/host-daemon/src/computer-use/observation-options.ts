import type { RuntimeThreadExecutionOptions } from "@bb/domain";
import type { CommandDispatchOptions } from "../command-dispatch-support.js";
import { resolveCodexComputerUseHostPaths } from "../codex-computer-use.js";

export async function withComputerUseObservation(
  execution: RuntimeThreadExecutionOptions,
  providerId: string,
  dynamicTools: readonly { name: string }[],
  host: Pick<CommandDispatchOptions, "codexComputerUseHostPaths">,
): Promise<RuntimeThreadExecutionOptions> {
  const { computerUseObservation: _untrusted, ...providerOptions } =
    execution.providerOptions;
  const enabled =
    providerId === "codex" &&
    dynamicTools.some((tool) => tool.name === "computer_use_scroll");
  const paths = enabled
    ? (host.codexComputerUseHostPaths ??
      (await resolveCodexComputerUseHostPaths()))
    : undefined;
  return {
    ...execution,
    providerOptions: {
      ...providerOptions,
      ...(paths
        ? {
            computerUseObservation: {
              clientPath: paths.clientPath,
              launcherPath: paths.launcherPath,
            },
          }
        : {}),
    },
  };
}
