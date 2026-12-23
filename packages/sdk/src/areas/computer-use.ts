import type {
  ThreadComputerUseAuditResponse,
  ThreadComputerUseControlResponse,
  ThreadComputerUseStatusResponse,
} from "@bb/server-contract";
import { signalRequestArgs, type CreateSdkAreaArgs } from "./common.js";

export interface ComputerUseStatusArgs {
  signal?: AbortSignal;
  threadId: string;
}

export interface ComputerUseListActionsArgs extends ComputerUseStatusArgs {
  limit?: number;
  offset?: number;
}

export interface ComputerUseControlArgs {
  threadId: string;
}

export type ComputerUseStatusResult = ThreadComputerUseStatusResponse;
export type ComputerUseListActionsResult = ThreadComputerUseAuditResponse;
export type ComputerUseControlResult = ThreadComputerUseControlResponse;

export interface ComputerUseArea {
  cancel(args: ComputerUseControlArgs): Promise<ComputerUseControlResult>;
  getStatus(args: ComputerUseStatusArgs): Promise<ComputerUseStatusResult>;
  listActions(
    args: ComputerUseListActionsArgs,
  ): Promise<ComputerUseListActionsResult>;
  pause(args: ComputerUseControlArgs): Promise<ComputerUseControlResult>;
}

function auditQuery(args: ComputerUseListActionsArgs): {
  limit?: string;
  offset?: string;
} {
  return {
    ...(args.limit === undefined ? {} : { limit: String(args.limit) }),
    ...(args.offset === undefined ? {} : { offset: String(args.offset) }),
  };
}

export function createComputerUseArea(
  args: CreateSdkAreaArgs,
): ComputerUseArea {
  const { transport } = args;
  return {
    async cancel(input) {
      return transport.readJson(
        transport.api.v1.threads[":id"]["computer-use"].cancel.$post({
          param: { id: input.threadId },
        }),
      );
    },
    async getStatus(input) {
      return transport.readJson(
        transport.api.v1.threads[":id"]["computer-use"].$get(
          { param: { id: input.threadId } },
          ...signalRequestArgs(input.signal),
        ),
      );
    },
    async listActions(input) {
      return transport.readJson(
        transport.api.v1.threads[":id"]["computer-use"].actions.$get(
          {
            param: { id: input.threadId },
            query: auditQuery(input),
          },
          ...signalRequestArgs(input.signal),
        ),
      );
    },
    async pause(input) {
      return transport.readJson(
        transport.api.v1.threads[":id"]["computer-use"].pause.$post({
          param: { id: input.threadId },
        }),
      );
    },
  };
}
