import { create } from "@bufbuild/protobuf";
import { Code, ConnectError, createRouterTransport } from "@connectrpc/connect";
import { afterEach, describe, expect, it } from "vitest";

import { DaemonApi } from "./daemon";
import {
  GroupItemSchema,
  GroupSchema,
  GroupsSchema,
  StartedService,
  type Group,
  type Groups,
} from "../gen/daemon/started_service_pb";

function makeGroup(tag: string, isExpand: boolean): Group {
  return create(GroupSchema, {
    tag,
    type: "selector",
    selectable: true,
    selected: "node-a",
    isExpand,
    items: [
      create(GroupItemSchema, {
        tag: "node-a",
        type: "shadowsocks",
        urlTestTime: 0n,
        urlTestDelay: 0,
      }),
    ],
  });
}

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

interface HarnessOptions {
  initialGroups: Group[];
  persistExpandOnServer?: boolean;
  onSetGroupExpand?: (groupTag: string, isExpand: boolean) => Promise<void> | void;
}

describe("DaemonApi setGroupExpand reconciliation", () => {
  const cleanups: (() => void)[] = [];

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()!();
    }
  });

  function createHarness(options: HarnessOptions) {
    let currentGroups = options.initialGroups;
    const expandCalls: { groupTag: string; isExpand: boolean }[] = [];
    let pushQueue: (() => void)[] = [];
    let closed = false;

    const pushGroups = (groups: Group[]) => {
      currentGroups = groups;
      const waiters = pushQueue;
      pushQueue = [];
      for (const wake of waiters) {
        wake();
      }
    };

    const transport = createRouterTransport((router) => {
      router.service(StartedService, {
        async *subscribeGroups(_request, context): AsyncIterable<Groups> {
          yield create(GroupsSchema, { group: currentGroups });
          while (!closed && !context.signal.aborted) {
            await new Promise<void>((resolve) => {
              const onAbort = () => resolve();
              context.signal.addEventListener("abort", onAbort, { once: true });
              pushQueue.push(() => {
                context.signal.removeEventListener("abort", onAbort);
                resolve();
              });
            });
            if (closed || context.signal.aborted) {
              return;
            }
            yield create(GroupsSchema, { group: currentGroups });
          }
        },
        async setGroupExpand(request) {
          expandCalls.push({ groupTag: request.groupTag, isExpand: request.isExpand });
          if (options.onSetGroupExpand !== undefined) {
            await options.onSetGroupExpand(request.groupTag, request.isExpand);
          }
          if (options.persistExpandOnServer) {
            currentGroups = currentGroups.map((group) =>
              group.tag === request.groupTag ? { ...group, isExpand: request.isExpand } : group,
            );
          }
          return {};
        },
      });
    });

    const api = new DaemonApi({ id: "test", name: "Test", url: "http://localhost:9090", secret: "" }, "en", transport);
    cleanups.push(() => {
      closed = true;
      pushGroups([]);
    });

    const waitNextUpdate = (): Promise<void> =>
      new Promise((resolve) => {
        const unsub = api.groups.subscribe(() => {
          unsub();
          resolve();
        });
      });

    return { api, expandCalls, pushGroups, waitNextUpdate };
  }

  function subscribeKeepalive(api: DaemonApi): () => void {
    const unsub = api.groups.subscribe(() => {});
    cleanups.push(unsub);
    return unsub;
  }

  it("persists toggled isExpand across tab unmount/remount while Shell subscription stays active", async () => {
    const { api, waitNextUpdate } = createHarness({
      initialGroups: [makeGroup("Proxy", false), makeGroup("Auto", true)],
      persistExpandOnServer: true,
    });

    const initialLoaded = waitNextUpdate();
    subscribeKeepalive(api);
    await initialLoaded;

    // Simulate GroupsView subscribing, toggling groups, unmounting on tab switch, and remounting.
    const unsubView1 = api.groups.subscribe(() => {});
    await api.setGroupExpand("Proxy", true);
    await api.setGroupExpand("Auto", false);
    unsubView1();

    const unsubView2 = api.groups.subscribe(() => {});
    const snapshotAfterReturn = api.groups.getSnapshot().data.groups;
    unsubView2();

    expect(snapshotAfterReturn.map((group) => [group.tag, group.isExpand])).toEqual([
      ["Proxy", true],
      ["Auto", false],
    ]);
  });

  it("preserves toggled isExpand across subsequent SubscribeGroups pushes when server lacks cacheFile", async () => {
    const { api, pushGroups, waitNextUpdate } = createHarness({
      initialGroups: [makeGroup("Proxy", false)],
      persistExpandOnServer: false,
    });

    const initialLoaded = waitNextUpdate();
    subscribeKeepalive(api);
    await initialLoaded;

    await api.setGroupExpand("Proxy", true);
    expect(api.groups.getSnapshot().data.groups[0].isExpand).toBe(true);

    // Server emits another snapshot (e.g. URL test completion) with stale isExpand: false.
    const pushed = waitNextUpdate();
    pushGroups([makeGroup("Proxy", false)]);
    await pushed;

    expect(api.groups.getSnapshot().data.groups[0].isExpand).toBe(true);
  });

  it("clears the local override once the server echoes the updated isExpand", async () => {
    const { api, pushGroups, waitNextUpdate } = createHarness({
      initialGroups: [makeGroup("Proxy", false)],
      persistExpandOnServer: true,
    });

    const initialLoaded = waitNextUpdate();
    subscribeKeepalive(api);
    await initialLoaded;

    await api.setGroupExpand("Proxy", true);

    // Server pushes echoed state matching the override.
    const echoed = waitNextUpdate();
    pushGroups([makeGroup("Proxy", true)]);
    await echoed;
    expect(api.groups.getSnapshot().data.groups[0].isExpand).toBe(true);

    // Later external change on server should apply cleanly since override was cleared.
    const externalUpdate = waitNextUpdate();
    pushGroups([makeGroup("Proxy", false)]);
    await externalUpdate;
    expect(api.groups.getSnapshot().data.groups[0].isExpand).toBe(false);
  });

  it("serializes rapid toggles on the same group and skips superseded intermediate RPCs", async () => {
    const firstRpcStarted = deferred<void>();
    const firstRpc = deferred<void>();
    let rpcCount = 0;
    const { api, expandCalls, waitNextUpdate } = createHarness({
      initialGroups: [makeGroup("Proxy", false)],
      persistExpandOnServer: true,
      onSetGroupExpand: async () => {
        rpcCount += 1;
        if (rpcCount === 1) {
          firstRpcStarted.resolve();
          await firstRpc.promise;
        }
      },
    });

    const initialLoaded = waitNextUpdate();
    subscribeKeepalive(api);
    await initialLoaded;

    const p1 = api.setGroupExpand("Proxy", true);
    expect(api.groups.getSnapshot().data.groups[0].isExpand).toBe(true);
    await firstRpcStarted.promise;

    const p2 = api.setGroupExpand("Proxy", false);
    const p3 = api.setGroupExpand("Proxy", true);
    expect(api.groups.getSnapshot().data.groups[0].isExpand).toBe(true);
    expect(expandCalls).toEqual([{ groupTag: "Proxy", isExpand: true }]);

    firstRpc.resolve();
    await Promise.all([p1, p2, p3]);

    // p2 was superseded by p3 before executing; only p1 and p3 hit the server.
    expect(expandCalls).toEqual([
      { groupTag: "Proxy", isExpand: true },
      { groupTag: "Proxy", isExpand: true },
    ]);
    expect(api.groups.getSnapshot().data.groups[0].isExpand).toBe(true);
  });

  it("rolls back to the last confirmed isExpand on RPC failure, including after a prior success", async () => {
    let shouldFail = true;
    const { api, pushGroups, waitNextUpdate } = createHarness({
      initialGroups: [makeGroup("Proxy", false)],
      persistExpandOnServer: false,
      onSetGroupExpand: () => {
        if (shouldFail) {
          throw new ConnectError("rpc failed", Code.Internal);
        }
      },
    });

    const initialLoaded = waitNextUpdate();
    subscribeKeepalive(api);
    await initialLoaded;

    // Initial toggle fails -> rolls back to initial confirmed false.
    await expect(api.setGroupExpand("Proxy", true)).rejects.toThrow();
    expect(api.groups.getSnapshot().data.groups[0].isExpand).toBe(false);

    // Succeed -> confirmed becomes true even though server snapshot wasn't pushed again.
    shouldFail = false;
    await api.setGroupExpand("Proxy", true);
    expect(api.groups.getSnapshot().data.groups[0].isExpand).toBe(true);

    // Next toggle to false fails -> rolls back to last confirmed true and retains its override.
    shouldFail = true;
    await expect(api.setGroupExpand("Proxy", false)).rejects.toThrow();
    expect(api.groups.getSnapshot().data.groups[0].isExpand).toBe(true);

    // Subsequent stale server push still honors the restored override for confirmed true.
    const pushed = waitNextUpdate();
    pushGroups([makeGroup("Proxy", false)]);
    await pushed;
    expect(api.groups.getSnapshot().data.groups[0].isExpand).toBe(true);
  });

  it("ignores pre-reload in-flight RPC completion after group returns post-reload", async () => {
    const firstRpcStarted = deferred<void>();
    const firstRpc = deferred<void>();
    let callCount = 0;
    const { api, pushGroups, waitNextUpdate } = createHarness({
      initialGroups: [makeGroup("Proxy", false)],
      persistExpandOnServer: false,
      onSetGroupExpand: async () => {
        callCount += 1;
        if (callCount === 1) {
          firstRpcStarted.resolve();
          await firstRpc.promise;
          return;
        }
        throw new ConnectError("rpc failed", Code.Internal);
      },
    });

    const initialLoaded = waitNextUpdate();
    subscribeKeepalive(api);
    await initialLoaded;

    // Start pre-reload toggle to true; pause while RPC is in-flight.
    const p1 = api.setGroupExpand("Proxy", true);
    await firstRpcStarted.promise;

    // Profile reload removes Proxy then restores it with isExpand: false.
    const cleared = waitNextUpdate();
    pushGroups([]);
    await cleared;
    const reloaded = waitNextUpdate();
    pushGroups([makeGroup("Proxy", false)]);
    await reloaded;
    expect(api.groups.getSnapshot().data.groups[0].isExpand).toBe(false);

    // Post-reload toggle starts before pre-reload p1 resolves, then post-reload RPC fails.
    const p2 = api.setGroupExpand("Proxy", true);
    firstRpc.resolve();
    await p1;
    await expect(p2).rejects.toThrow();

    // Pre-reload p1 must not pollute post-reload confirmed state: rollback lands on false.
    expect(api.groups.getSnapshot().data.groups[0].isExpand).toBe(false);
  });

  it("prunes stale expand state when groups disappear on service stop or reload", async () => {
    const { api, pushGroups, waitNextUpdate } = createHarness({
      initialGroups: [makeGroup("Proxy", false)],
      persistExpandOnServer: false,
    });

    const initialLoaded = waitNextUpdate();
    subscribeKeepalive(api);
    await initialLoaded;

    await api.setGroupExpand("Proxy", true);
    expect(api.groups.getSnapshot().data.groups[0].isExpand).toBe(true);

    // Service stops / profile reloads without Proxy.
    const cleared = waitNextUpdate();
    pushGroups([]);
    await cleared;

    // Proxy comes back from server with isExpand: false; stale override was pruned.
    const reloaded = waitNextUpdate();
    pushGroups([makeGroup("Proxy", false)]);
    await reloaded;
    expect(api.groups.getSnapshot().data.groups[0].isExpand).toBe(false);
  });
});
