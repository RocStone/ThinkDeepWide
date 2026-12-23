import type {
  CreateSshConnectionRequest,
  SshConnection,
  SshConnectionListResponse,
  UpdateSshConnectionRequest,
} from "@bb/server-contract";
import { signalRequestArgs, type CreateSdkAreaArgs } from "./common.js";

export interface SshConnectionsArea {
  list(args?: { signal?: AbortSignal }): Promise<SshConnectionListResponse>;
  create(input: CreateSshConnectionRequest): Promise<SshConnection>;
  update(args: { id: string } & UpdateSshConnectionRequest): Promise<SshConnection>;
  restart(args: { id: string }): Promise<SshConnection>;
  remove(args: { id: string }): Promise<{ ok: true }>;
}

export function createSshConnectionsArea(
  args: CreateSdkAreaArgs,
): SshConnectionsArea {
  const { transport } = args;
  return {
    async list(input) {
      return transport.readJson(
        transport.api.v1["ssh-connections"].$get(
          {},
          ...signalRequestArgs(input?.signal),
        ),
      );
    },
    async create(input) {
      return transport.readJson(
        transport.api.v1["ssh-connections"].$post({ json: input }),
      );
    },
    async update(input) {
      const { id, ...json } = input;
      return transport.readJson(
        transport.api.v1["ssh-connections"][":id"].$patch({
          param: { id },
          json,
        }),
      );
    },
    async restart(input) {
      return transport.readJson(
        transport.api.v1["ssh-connections"][":id"].restart.$post({
          param: { id: input.id },
        }),
      );
    },
    async remove(input) {
      return transport.readJson(
        transport.api.v1["ssh-connections"][":id"].$delete({
          param: { id: input.id },
        }),
      );
    },
  };
}
