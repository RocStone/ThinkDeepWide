import {
  listPublicHosts,
  upsertHost,
  type DbConnection,
  type DbNotifier,
} from "@bb/db";

export interface BindableHost {
  id: string;
  name: string;
}

export type SshHostBindPlan =
  | { kind: "reuse"; hostId: string }
  | { kind: "create"; name: string };

export function planSshHostBind(args: {
  alias: string;
  primaryHostId: string | null;
  hosts: readonly BindableHost[];
}): SshHostBindPlan {
  const named = args.hosts.find((host) => host.name === args.alias);
  if (named) {
    return { kind: "reuse", hostId: named.id };
  }
  return { kind: "create", name: args.alias };
}

export function createSshHostBinder(args: {
  db: DbConnection;
  hub: DbNotifier;
  primaryHostId: () => string | null;
}): (alias: string) => Promise<{ hostId: string }> {
  return async (alias: string) => {
    const plan = planSshHostBind({
      alias,
      primaryHostId: args.primaryHostId(),
      hosts: listPublicHosts(args.db),
    });
    if (plan.kind === "reuse") {
      return { hostId: plan.hostId };
    }
    const created = upsertHost(args.db, args.hub, {
      name: plan.name,
      type: "persistent",
    });
    return { hostId: created.id };
  };
}
