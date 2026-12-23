import { notifyManager, type QueryClient } from "@tanstack/react-query";
import type { Host } from "@bb/domain";
import type {
  ThreadResponse,
  ThreadTimelineResponse,
  ThreadWithIncludesResponse,
} from "@bb/server-contract";
import {
  environmentQueryKey,
  hostQueryKey,
  hostsQueryKey,
  threadQueryKey,
  threadTimelineQueryKey,
  threadTimelineSnapshotQueryKey,
} from "../queries/query-keys";

type HostList = Host[];
type HostListQueryData = HostList | undefined;

interface UpsertHostListArgs {
  host: Host;
  hosts: HostListQueryData;
}

interface ThreadDetailBootstrapIngestionArgs {
  queryClient: QueryClient;
  thread: ThreadWithIncludesResponse;
}

interface ReplaceThreadTimelineArgs {
  queryClient: QueryClient;
  threadId: string;
  timeline: ThreadTimelineResponse;
}

interface CacheThreadTimelineSnapshotsArgs {
  queryClient: QueryClient;
  snapshots: ReadonlyArray<{
    threadId: string;
    throughSequence: number | null;
    timeline: ThreadTimelineResponse;
  }>;
}

function stripThreadIncludes(
  thread: ThreadWithIncludesResponse,
): ThreadResponse {
  const { environment, host, ...threadResponse } = thread;
  return threadResponse;
}

function upsertHostList({ host, hosts }: UpsertHostListArgs): HostList {
  if (!hosts) {
    return [host];
  }

  let found = false;
  const nextHosts = hosts.map((candidate) => {
    if (candidate.id !== host.id) {
      return candidate;
    }
    found = true;
    return host;
  });

  return found ? nextHosts : [...hosts, host];
}

export function ingestThreadDetailBootstrap({
  queryClient,
  thread,
}: ThreadDetailBootstrapIngestionArgs): void {
  queryClient.setQueryData(
    threadQueryKey(thread.id),
    stripThreadIncludes(thread),
  );

  if (thread.environment) {
    queryClient.setQueryData(
      environmentQueryKey(thread.environment.id),
      thread.environment,
    );
  }

  if (thread.host) {
    const host = thread.host;
    queryClient.setQueryData(hostQueryKey(host.id), host);
    queryClient.setQueryData<HostList>(hostsQueryKey(), (hosts) =>
      upsertHostList({ host, hosts }),
    );
  }
}

export function replaceThreadTimeline({
  queryClient,
  threadId,
  timeline,
}: ReplaceThreadTimelineArgs): void {
  queryClient.setQueryData(threadTimelineQueryKey(threadId), timeline);
}

export function cacheThreadTimelineSnapshots({
  queryClient,
  snapshots,
}: CacheThreadTimelineSnapshotsArgs): void {
  notifyManager.batch(() => {
    for (const snapshot of snapshots) {
      queryClient.setQueryData(
        threadTimelineSnapshotQueryKey(
          snapshot.threadId,
          snapshot.throughSequence,
        ),
        snapshot.timeline,
      );
    }
  });
}
