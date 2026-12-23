import { listComputerUseActionsForThread } from "@bb/db";
import {
  publicApiRoutes,
  typedRoutes,
  type PublicApiSchema,
} from "@bb/server-contract";
import type { Hono } from "hono";
import type { AppDeps } from "../../types.js";
import { ApiError } from "../../errors.js";
import {
  controlComputerUseRun,
  getComputerUseStatus,
} from "../../services/computer-use/computer-use-control.js";
import { requirePublicThreadEnvironmentAllowingDestroyed } from "../../services/lib/entity-lookup.js";
import {
  parseBoundedPositiveOptionalInteger,
  parseOptionalInteger,
} from "../../services/lib/validation.js";

const DEFAULT_ACTION_AUDIT_LIMIT = 20;
const MAX_ACTION_AUDIT_LIMIT = 100;

export function registerThreadComputerUseRoutes(
  app: Hono,
  deps: AppDeps,
): void {
  const { get, post } = typedRoutes<PublicApiSchema>(app, {
    onValidationError: (message) =>
      new ApiError(400, "invalid_request", message),
  });
  const routes = publicApiRoutes.threads;

  get(routes.computerUse, async (context) => {
    const { environment, thread } =
      requirePublicThreadEnvironmentAllowingDestroyed(
        deps.db,
        context.req.param("id"),
      );
    return context.json(
      await getComputerUseStatus(deps, {
        hostId: environment.hostId,
        providerId: thread.providerId,
        threadId: thread.id,
      }),
    );
  });

  get(routes.computerUseAudit, (context, query) => {
    const { thread } = requirePublicThreadEnvironmentAllowingDestroyed(
      deps.db,
      context.req.param("id"),
    );
    const limit = parseBoundedPositiveOptionalInteger({
      defaultValue: DEFAULT_ACTION_AUDIT_LIMIT,
      max: MAX_ACTION_AUDIT_LIMIT,
      name: "limit",
      value: query?.limit,
    });
    const offset = parseOptionalInteger(query?.offset, "offset") ?? 0;
    if (offset < 0) {
      throw new ApiError(400, "invalid_request", "offset must be non-negative");
    }
    const rows = listComputerUseActionsForThread(deps.db, thread.id, {
      limit: limit + 1,
      offset,
    });
    const hasNextPage = rows.length > limit;
    return context.json({
      actions: hasNextPage ? rows.slice(0, limit) : rows,
      nextOffset: hasNextPage ? offset + limit : null,
    });
  });

  post(routes.pauseComputerUse, async (context) => {
    const { thread } = requirePublicThreadEnvironmentAllowingDestroyed(
      deps.db,
      context.req.param("id"),
    );
    return context.json(
      await controlComputerUseRun(deps, {
        mode: "pause",
        threadId: thread.id,
      }),
    );
  });

  post(routes.cancelComputerUse, async (context) => {
    const { thread } = requirePublicThreadEnvironmentAllowingDestroyed(
      deps.db,
      context.req.param("id"),
    );
    return context.json(
      await controlComputerUseRun(deps, {
        mode: "cancel",
        threadId: thread.id,
      }),
    );
  });
}
