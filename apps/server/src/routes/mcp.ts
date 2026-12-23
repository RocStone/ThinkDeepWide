import {
  publicApiRoutes,
  typedRoutes,
  type PublicApiSchema,
} from "@bb/server-contract";
import type { Hono } from "hono";
import type { AppDeps } from "../types.js";
import { ApiError } from "../errors.js";
import {
  cancelMcpOperation,
  listMcpServers,
  loginMcpServer,
  reloadMcpServers,
} from "../services/providers/mcp-management.js";

export function registerMcpRoutes(app: Hono, deps: AppDeps): void {
  const { get, post } = typedRoutes<PublicApiSchema>(app, {
    onValidationError: (message) => new ApiError(400, "invalid_request", message),
  });
  const routes = publicApiRoutes.system;

  get(routes.mcpList, async (context, query) =>
    context.json(await listMcpServers(deps, query)),
  );

  post(routes.mcpLogin, async (context, request) =>
    context.json(await loginMcpServer(deps, request)),
  );

  post(routes.mcpCancel, async (context, request) =>
    context.json(await cancelMcpOperation(deps, request)),
  );

  post(routes.mcpReload, async (context, request) =>
    context.json(await reloadMcpServers(deps, request)),
  );
}
