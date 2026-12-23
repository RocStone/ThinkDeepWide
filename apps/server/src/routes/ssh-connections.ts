import {
  publicApiRoutes,
  typedRoutes,
  type PublicApiSchema,
} from "@bb/server-contract";
import type { Hono } from "hono";
import type { AppDeps } from "../types.js";
import { ApiError } from "../errors.js";
import {
  getGateAuthKind,
  type GateAuthHeaderReader,
} from "../request-context.js";
import type { SshConnectionService } from "../services/ssh-connections/service.js";

function assertLocalManagementAllowed(context: GateAuthHeaderReader): void {
  if (getGateAuthKind(context) === "machine") {
    throw new ApiError(
      403,
      "machine_host_management_forbidden",
      "Machine credentials cannot manage SSH connections",
    );
  }
}

export function registerSshConnectionRoutes(
  app: Hono,
  _deps: AppDeps,
  sshConnections: SshConnectionService,
): void {
  const { del, get, patch, post } = typedRoutes<PublicApiSchema>(app, {
    onValidationError: (message) =>
      new ApiError(400, "invalid_request", message),
  });
  const routes = publicApiRoutes.sshConnections;

  get(routes.list, async (context) => {
    assertLocalManagementAllowed(context);
    return context.json(await sshConnections.list());
  });

  post(routes.create, async (context, payload) => {
    assertLocalManagementAllowed(context);
    return context.json(await sshConnections.create(payload), 201);
  });

  patch(routes.update, async (context, payload) => {
    assertLocalManagementAllowed(context);
    return context.json(
      await sshConnections.update(context.req.param("id"), payload),
    );
  });

  post(routes.restart, async (context) => {
    assertLocalManagementAllowed(context);
    return context.json(await sshConnections.restart(context.req.param("id")));
  });

  del(routes.delete, async (context) => {
    assertLocalManagementAllowed(context);
    await sshConnections.remove(context.req.param("id"));
    return context.json({ ok: true as const });
  });
}
