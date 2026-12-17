import type { DescMessage, DescMethodBiDiStreaming } from "@bufbuild/protobuf";
import type { Client } from "@connectrpc/connect";
import { Code, ConnectError, createClient } from "@connectrpc/connect";
import { createGrpcWebTransport } from "@connectrpc/connect-web";

import { MIN_API_VERSION } from "../app/capabilities";
import {
  Connection,
  ConnectionEventType,
  DeprecatedWarning,
  Group,
  GroupItem,
  LogLevel,
  ServiceStatus,
  ServiceStatus_Type,
  StartedService,
  Status,
  TailscaleEndpointStatus,
  USBIPServerStatus,
  type OpenConnectEndpointStatus,
  type OpenVPNEndpointStatus,
} from "../gen/daemon/started_service_pb";
import {
  openBidirectionalStream,
  type BidirectionalStream,
  type BidirectionalStreamHandlers,
} from "./bidirectional";
import { serverConnectUrl, type Server } from "./config";
import { StreamStore } from "./stream";

export const STATUS_HISTORY_LENGTH = 30;
const LOG_MAX_ENTRIES = 3000;
const CLOSED_CONNECTIONS_MAX = 1000;

export interface ServiceStatusData {
  status: ServiceStatus | null;
}

export interface StatusData {
  current: Status | null;
  uplinkHistory: number[];
  downlinkHistory: number[];
}

export interface GroupsData {
  groups: Group[];
  loaded: boolean;
}

export interface ClashModeData {
  modeList: string[];
  currentMode: string;
  loaded: boolean;
}

export interface LogEntry {
  id: number;
  level: LogLevel;
  message: string;
  receivedAt: number | null;
}

export interface LogsData {
  entries: LogEntry[];
  defaultLevel: LogLevel | null;
  defaultLevelResolved: boolean;
  startedAt: number | null;
}

export interface ConnectionRow {
  connection: Connection;
  uplinkRate: number;
  downlinkRate: number;
  uplinkTotal: bigint;
  downlinkTotal: bigint;
  closedAt: number | null;
}

export interface ConnectionsData {
  rows: Map<string, ConnectionRow>;
  loaded: boolean;
}

export interface OutboundsData {
  outbounds: GroupItem[];
  loaded: boolean;
}

export interface TailscaleData {
  endpoints: TailscaleEndpointStatus[];
  loaded: boolean;
}

export interface UsbipData {
  servers: USBIPServerStatus[];
  loaded: boolean;
}

export interface OpenConnectData {
  endpoints: OpenConnectEndpointStatus[];
  loaded: boolean;
}

export interface OpenVPNData {
  endpoints: OpenVPNEndpointStatus[];
  loaded: boolean;
}

export interface ServerInfo {
  version: string;
  apiVersion: number;
}

const SUBSCRIPTION_INTERVAL = 1_000_000_000n;

export class DaemonApi {
  readonly config: Server;
  readonly client: Client<typeof StartedService>;
  private language: string;

  readonly serviceStatus: StreamStore<ServiceStatusData>;
  readonly status: StreamStore<StatusData>;
  readonly groups: StreamStore<GroupsData>;
  readonly clashMode: StreamStore<ClashModeData>;
  readonly logs: StreamStore<LogsData>;
  readonly connections: StreamStore<ConnectionsData>;
  readonly outbounds: StreamStore<OutboundsData>;
  readonly tailscale: StreamStore<TailscaleData>;
  readonly usbip: StreamStore<UsbipData>;
  readonly openConnect: StreamStore<OpenConnectData>;
  readonly openVPN: StreamStore<OpenVPNData>;

  private logSequence = 0;
  private versionCache: ServerInfo | null = null;
  private versionPromise: Promise<ServerInfo> | null = null;
  private disposalController = new AbortController();

  constructor(config: Server, language = "") {
    this.config = config;
    this.language = language;
    this.client = createClient(
      StartedService,
      createGrpcWebTransport({
        baseUrl: serverConnectUrl(config.url),
        interceptors: [
          (next) => async (request) => {
            if (this.language) {
              request.header.set("Accept-Language", this.language);
            }
            if (config.secret) {
              request.header.set("Authorization", `Bearer ${config.secret}`);
            }
            if (!request.stream) {
              const { signal, cleanup } = linkAbortSignals(
                this.disposalController.signal,
                request.signal,
              );
              try {
                return await next({ ...request, signal });
              } finally {
                cleanup();
              }
            }
            return next(request);
          },
        ],
      }),
    );

    this.serviceStatus = new StreamStore<ServiceStatusData>(
      () => ({ status: null }),
      async ({ signal, update }) => {
        for await (const message of this.client.subscribeServiceStatus({}, { signal })) {
          update((data) => ({ ...data, status: message }));
        }
      },
    );

    this.status = new StreamStore<StatusData>(
      () => ({ current: null, uplinkHistory: [], downlinkHistory: [] }),
      async ({ signal, update }) => {
        for await (const message of this.client.subscribeStatus(
          { interval: SUBSCRIPTION_INTERVAL },
          { signal },
        )) {
          update((data) => ({
            current: message,
            uplinkHistory: appendHistory(data.uplinkHistory, Number(message.uplink)),
            downlinkHistory: appendHistory(data.downlinkHistory, Number(message.downlink)),
          }));
        }
      },
    );

    this.groups = new StreamStore<GroupsData>(
      () => ({ groups: [], loaded: false }),
      async ({ signal, update }) => {
        for await (const message of this.client.subscribeGroups({}, { signal })) {
          update(() => ({ groups: message.group, loaded: true }));
        }
      },
    );

    this.clashMode = new StreamStore<ClashModeData>(
      () => ({ modeList: [], currentMode: "", loaded: false }),
      async ({ signal, update }) => {
        const initial = await this.client.getClashModeStatus({}, { signal });
        update(() => ({
          modeList: initial.modeList,
          currentMode: initial.currentMode,
          loaded: true,
        }));
        for await (const message of this.client.subscribeClashMode({}, { signal })) {
          update((data) => ({ ...data, currentMode: message.mode }));
        }
      },
    );

    this.logs = new StreamStore<LogsData>(
      () => ({ entries: [], defaultLevel: null, defaultLevelResolved: false, startedAt: null }),
      async ({ signal, update, patch }) => {
        let levelFetched = false;
        let startedAtFetched = false;
        let metadataGeneration = 0;
        let hasReceivedMessage = false;
        const attemptController = new AbortController();
        const { signal: metadataSignal, cleanup: cleanupMetadataSignal } = linkAbortSignals(
          signal,
          attemptController.signal,
        );
        // Fetch metadata in parallel via patch() so the default log level arrives without
        // flickering or prematurely marking a failing log stream as active.
        const fetchLogMetadata = () => {
          if (metadataSignal.aborted) {
            return;
          }
          const statusType = this.serviceStatus.getSnapshot().data.status?.status;
          if (
            statusType !== ServiceStatus_Type.STARTING &&
            statusType !== ServiceStatus_Type.STARTED
          ) {
            patch((data) =>
              data.defaultLevelResolved ? data : { ...data, defaultLevelResolved: true },
            );
            return;
          }
          const generation = metadataGeneration;
          if (!levelFetched) {
            levelFetched = true;
            void this.client.getDefaultLogLevel({}, { signal: metadataSignal }).then(
              (defaultLevel) => {
                if (!metadataSignal.aborted && generation === metadataGeneration) {
                  patch((data) => ({
                    ...data,
                    defaultLevel: defaultLevel.level,
                    defaultLevelResolved: true,
                  }));
                }
              },
              () => {
                if (!metadataSignal.aborted && generation === metadataGeneration) {
                  levelFetched = false;
                  patch((data) =>
                    data.defaultLevelResolved ? data : { ...data, defaultLevelResolved: true },
                  );
                }
              },
            );
          }
          if (!startedAtFetched) {
            startedAtFetched = true;
            void this.client.getStartedAt({}, { signal: metadataSignal }).then(
              (startedAtResponse) => {
                if (metadataSignal.aborted || generation !== metadataGeneration) {
                  return;
                }
                const value = Number(startedAtResponse.startedAt);
                if (Number.isFinite(value) && value > 0) {
                  patch((data) => ({ ...data, startedAt: value }));
                } else {
                  startedAtFetched = false;
                }
              },
              () => {
                if (!metadataSignal.aborted && generation === metadataGeneration) {
                  startedAtFetched = false;
                }
              },
            );
          }
        };
        fetchLogMetadata();
        const unsubscribeStatus = this.serviceStatus.subscribe(fetchLogMetadata);
        try {
          for await (const message of this.client.subscribeLog({}, { signal })) {
            const receivedAt = message.reset ? null : Date.now();
            update((data) => {
              let entries = message.reset ? [] : data.entries;
              const appended = message.messages.map((logMessage) => ({
                id: this.logSequence++,
                level: logMessage.level,
                message: logMessage.message,
                receivedAt,
              }));
              entries = entries.concat(appended);
              if (entries.length > LOG_MAX_ENTRIES) {
                entries = entries.slice(entries.length - LOG_MAX_ENTRIES);
              }
              return { ...data, entries };
            });
            // SubscribeLog always sends reset=true on its initial snapshot; only re-fetch
            // metadata on subsequent resets (log clear or daemon restart).
            if (hasReceivedMessage && message.reset) {
              metadataGeneration += 1;
              levelFetched = false;
              startedAtFetched = false;
              fetchLogMetadata();
            }
            hasReceivedMessage = true;
          }
        } finally {
          attemptController.abort();
          cleanupMetadataSignal();
          unsubscribeStatus();
        }
      },
    );

    this.connections = new StreamStore<ConnectionsData>(
      () => ({ rows: new Map(), loaded: false }),
      async ({ signal, update }) => {
        for await (const message of this.client.subscribeConnections(
          { interval: SUBSCRIPTION_INTERVAL },
          { signal },
        )) {
          update((data) => {
            const rows = message.reset ? new Map<string, ConnectionRow>() : new Map(data.rows);
            for (const event of message.events) {
              switch (event.type) {
                case ConnectionEventType.CONNECTION_EVENT_NEW: {
                  if (!event.connection) {
                    break;
                  }
                  rows.set(event.id, {
                    connection: event.connection,
                    uplinkRate: 0,
                    downlinkRate: 0,
                    uplinkTotal: event.connection.uplinkTotal,
                    downlinkTotal: event.connection.downlinkTotal,
                    closedAt:
                      event.connection.closedAt > 0n ? Number(event.connection.closedAt) : null,
                  });
                  break;
                }
                case ConnectionEventType.CONNECTION_EVENT_UPDATE: {
                  const row = rows.get(event.id);
                  if (!row) {
                    break;
                  }
                  rows.set(event.id, {
                    ...row,
                    uplinkRate: Number(event.uplinkDelta),
                    downlinkRate: Number(event.downlinkDelta),
                    uplinkTotal: row.uplinkTotal + event.uplinkDelta,
                    downlinkTotal: row.downlinkTotal + event.downlinkDelta,
                  });
                  break;
                }
                case ConnectionEventType.CONNECTION_EVENT_CLOSED: {
                  const row = rows.get(event.id);
                  const closedAt = event.closedAt > 0n ? Number(event.closedAt) : Date.now();
                  if (event.connection) {
                    rows.set(event.id, {
                      connection: event.connection,
                      uplinkRate: 0,
                      downlinkRate: 0,
                      uplinkTotal: event.connection.uplinkTotal,
                      downlinkTotal: event.connection.downlinkTotal,
                      closedAt,
                    });
                  } else if (row) {
                    rows.set(event.id, {
                      ...row,
                      uplinkRate: 0,
                      downlinkRate: 0,
                      closedAt,
                    });
                  }
                  break;
                }
              }
            }
            pruneClosedRows(rows);
            return { rows, loaded: true };
          });
        }
      },
      true,
    );

    this.outbounds = new StreamStore<OutboundsData>(
      () => ({ outbounds: [], loaded: false }),
      async ({ signal, update }) => {
        for await (const message of this.client.subscribeOutbounds({}, { signal })) {
          update(() => ({ outbounds: message.outbounds, loaded: true }));
        }
      },
    );

    this.tailscale = new StreamStore<TailscaleData>(
      () => ({ endpoints: [], loaded: false }),
      async ({ signal, update }) => {
        for await (const message of this.client.subscribeTailscaleStatus({}, { signal })) {
          update(() => ({ endpoints: message.endpoints, loaded: true }));
        }
      },
    );

    this.usbip = new StreamStore<UsbipData>(
      () => ({ servers: [], loaded: false }),
      async ({ signal, update }) => {
        await this.requireApiVersion(MIN_API_VERSION.usbip);
        for await (const message of this.client.subscribeUSBIPServerStatus({}, { signal })) {
          update(() => ({ servers: message.servers, loaded: true }));
        }
      },
    );

    this.openConnect = new StreamStore<OpenConnectData>(
      () => ({ endpoints: [], loaded: false }),
      async ({ signal, update }) => {
        await this.requireApiVersion(MIN_API_VERSION.openVpnAndOpenConnect);
        for await (const message of this.client.subscribeOpenConnectStatus({}, { signal })) {
          update(() => ({ endpoints: message.endpoints, loaded: true }));
        }
      },
      true,
    );

    this.openVPN = new StreamStore<OpenVPNData>(
      () => ({ endpoints: [], loaded: false }),
      async ({ signal, update }) => {
        await this.requireApiVersion(MIN_API_VERSION.openVpnAndOpenConnect);
        for await (const message of this.client.subscribeOpenVPNStatus({}, { signal })) {
          update(() => ({ endpoints: message.endpoints, loaded: true }));
        }
      },
      true,
    );
  }

  setLanguage(language: string): void {
    this.language = language;
  }

  dispose(): void {
    this.versionPromise = null;
    const controller = this.disposalController;
    // Rotate the controller so React StrictMode's simulated unmount/remount leaves this instance usable.
    this.disposalController = new AbortController();
    controller.abort();
  }

  openBidirectionalStream<I extends DescMessage, O extends DescMessage>(
    method: DescMethodBiDiStreaming<I, O>,
    handlers: BidirectionalStreamHandlers<O>,
  ): BidirectionalStream<I> {
    return openBidirectionalStream(this.config, this.language, method, handlers);
  }

  retryNow(): void {
    this.serviceStatus.retryNow();
    this.status.retryNow();
    this.groups.retryNow();
    this.clashMode.retryNow();
    this.logs.retryNow();
    this.connections.retryNow();
    this.outbounds.retryNow();
    this.tailscale.retryNow();
    this.usbip.retryNow();
    this.openConnect.retryNow();
    this.openVPN.retryNow();
  }

  reconnectNow(): void {
    this.serviceStatus.reconnectNow();
    this.status.reconnectNow();
    this.groups.reconnectNow();
    this.clashMode.reconnectNow();
    this.logs.reconnectNow();
    this.connections.reconnectNow();
    this.outbounds.reconnectNow();
    this.tailscale.reconnectNow();
    this.usbip.reconnectNow();
    this.openConnect.reconnectNow();
    this.openVPN.reconnectNow();
  }

  private async withUnarySignal<T>(
    signal: AbortSignal | undefined,
    run: (combinedSignal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    const { signal: combined, cleanup } = linkAbortSignals(this.disposalController.signal, signal);
    try {
      return await run(combined);
    } finally {
      cleanup();
    }
  }

  async urlTest(outboundTag: string, signal?: AbortSignal): Promise<void> {
    await this.withUnarySignal(signal, (combined) =>
      this.client.uRLTest({ outboundTag }, { signal: combined }),
    );
  }

  async selectOutbound(groupTag: string, outboundTag: string, signal?: AbortSignal): Promise<void> {
    await this.withUnarySignal(signal, (combined) =>
      this.client.selectOutbound({ groupTag, outboundTag }, { signal: combined }),
    );
  }

  async setGroupExpand(groupTag: string, isExpand: boolean, signal?: AbortSignal): Promise<void> {
    await this.withUnarySignal(signal, (combined) =>
      this.client.setGroupExpand({ groupTag, isExpand }, { signal: combined }),
    );
  }

  async setClashMode(mode: string, signal?: AbortSignal): Promise<void> {
    await this.withUnarySignal(signal, (combined) =>
      this.client.setClashMode({ mode }, { signal: combined }),
    );
  }

  async closeConnection(id: string, signal?: AbortSignal): Promise<void> {
    await this.withUnarySignal(signal, (combined) =>
      this.client.closeConnection({ id }, { signal: combined }),
    );
  }

  async closeAllConnections(signal?: AbortSignal): Promise<void> {
    await this.withUnarySignal(signal, (combined) =>
      this.client.closeAllConnections({}, { signal: combined }),
    );
  }

  async clearLogs(signal?: AbortSignal): Promise<void> {
    await this.withUnarySignal(signal, (combined) =>
      this.client.clearLogs({}, { signal: combined }),
    );
  }

  async serverInfo(): Promise<ServerInfo> {
    if (this.versionCache) {
      return this.versionCache;
    }
    if (!this.versionPromise) {
      const signal = this.disposalController.signal;
      const promise = this.client
        .getVersion({}, { signal })
        .then((response) => {
          const info = { version: response.version, apiVersion: response.apiVersion };
          if (!signal.aborted) {
            this.versionCache = info;
          }
          if (this.versionPromise === promise) {
            this.versionPromise = null;
          }
          return info;
        })
        .catch((error: unknown) => {
          if (this.versionPromise === promise) {
            this.versionPromise = null;
          }
          throw error;
        });
      this.versionPromise = promise;
    }
    return this.versionPromise;
  }

  private async requireApiVersion(min: number): Promise<void> {
    const { apiVersion } = await this.serverInfo();
    if (apiVersion < min) {
      throw new ConnectError(`requires server API version ${min}`, Code.Unimplemented);
    }
  }

  async getStartedAt(signal?: AbortSignal): Promise<number> {
    const response = await this.withUnarySignal(signal, (combined) =>
      this.client.getStartedAt({}, { signal: combined }),
    );
    return Number(response.startedAt);
  }

  async getDeprecatedWarnings(signal?: AbortSignal): Promise<DeprecatedWarning[]> {
    const response = await this.withUnarySignal(signal, (combined) =>
      this.client.getDeprecatedWarnings({}, { signal: combined }),
    );
    return response.warnings;
  }

  async setTailscaleExitNode(
    endpointTag: string,
    stableID: string,
    signal?: AbortSignal,
  ): Promise<void> {
    await this.withUnarySignal(signal, (combined) =>
      this.client.setTailscaleExitNode({ endpointTag, stableID }, { signal: combined }),
    );
  }

  async tailscaleLogout(endpointTag: string, signal?: AbortSignal): Promise<void> {
    await this.withUnarySignal(signal, (combined) =>
      this.client.tailscaleLogout({ endpointTag }, { signal: combined }),
    );
  }
}

function linkAbortSignals(
  primary: AbortSignal,
  secondary?: AbortSignal,
): { signal: AbortSignal; cleanup: () => void } {
  if (!secondary || secondary === primary) {
    return { signal: primary, cleanup: () => {} };
  }
  if (typeof AbortSignal.any === "function") {
    return { signal: AbortSignal.any([primary, secondary]), cleanup: () => {} };
  }
  const controller = new AbortController();
  if (primary.aborted) {
    controller.abort(primary.reason);
    return { signal: controller.signal, cleanup: () => {} };
  }
  if (secondary.aborted) {
    controller.abort(secondary.reason);
    return { signal: controller.signal, cleanup: () => {} };
  }
  const onPrimaryAbort = () => controller.abort(primary.reason);
  const onSecondaryAbort = () => controller.abort(secondary.reason);
  primary.addEventListener("abort", onPrimaryAbort, { once: true });
  secondary.addEventListener("abort", onSecondaryAbort, { once: true });
  return {
    signal: controller.signal,
    cleanup: () => {
      primary.removeEventListener("abort", onPrimaryAbort);
      secondary.removeEventListener("abort", onSecondaryAbort);
    },
  };
}

function appendHistory(history: number[], value: number): number[] {
  const next = history.concat(value);
  if (next.length > STATUS_HISTORY_LENGTH) {
    return next.slice(next.length - STATUS_HISTORY_LENGTH);
  }
  return next;
}

function pruneClosedRows(rows: Map<string, ConnectionRow>) {
  let closedCount = 0;
  for (const row of rows.values()) {
    if (row.closedAt !== null) {
      closedCount += 1;
    }
  }
  if (closedCount <= CLOSED_CONNECTIONS_MAX) {
    return;
  }
  const closedRows: { id: string; closedAt: number }[] = [];
  for (const [id, row] of rows) {
    if (row.closedAt !== null) {
      closedRows.push({ id, closedAt: row.closedAt });
    }
  }
  closedRows.sort((left, right) => left.closedAt - right.closedAt);
  for (let i = 0; i < closedRows.length - CLOSED_CONNECTIONS_MAX; i++) {
    rows.delete(closedRows[i].id);
  }
}
