import {
  useEffect,
  useId,
  useMemo,
  useState,
  type ComponentPropsWithoutRef,
  type ReactNode,
} from "react";
import {
  Activity,
  AlertTriangle,
  ArrowLeftRight,
  ChevronRight,
  Globe,
  Loader2,
  Play,
  Route,
  Square,
  Usb,
} from "lucide-react";

import {
  formatBitrate,
  natFilteringDescription,
  natFilteringTone,
  natMappingDescription,
  natMappingTone,
  proxyDisplayType,
  type DelayTone,
} from "@/api/format";
import { useStream } from "@/api/stream";
import { useSupportsCapability } from "@/app/capabilities";
import { navigate, useApi } from "@/app/context";
import { useStreamingAction } from "@/app/hooks";
import { useI18n } from "@/app/i18n";
import { PageHeader } from "@/components/layout/PageHeader";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import {
  ServiceStatus_Type,
  type NetworkQualityTestProgress,
  type STUNTestProgress,
  type TailscaleEndpointStatus,
} from "@/gen/daemon/started_service_pb";
import { useTaildropSendSessions } from "@/lib/taildropSend";
import { cn } from "@/lib/utils";
import {
  TUNNEL_STATE_TONES,
  TunnelEndpointDetailDialog,
  tunnelEndpointTitle,
  type TunnelEndpointSelection,
} from "./tools/TunnelEndpointDetailDialog";

const NETWORK_QUALITY_DEFAULT_URL = "https://mensura.cdn-apple.com/api/v1/gm/config";
const STUN_DEFAULT_SERVER = "stun.voipgate.com:3478";
const DEFAULT_OUTBOUND_VALUE = "__default__";

export type SemanticTone = DelayTone | "info";

const TONE_DOT_CLASSES: Record<SemanticTone, string> = {
  good: "bg-status-good",
  medium: "bg-status-medium",
  bad: "bg-status-bad",
  info: "bg-status-info",
  neutral: "bg-muted-foreground/50",
};

const TONE_BADGE_CLASSES: Record<SemanticTone, string> = {
  good: "border-status-good/25 bg-status-good/12 text-status-good",
  medium: "border-status-medium/25 bg-status-medium/12 text-status-medium",
  bad: "border-status-bad/25 bg-status-bad/12 text-status-bad",
  info: "border-status-info/25 bg-status-info/12 text-status-info",
  neutral: "border-border bg-secondary text-secondary-foreground",
};

const TAILSCALE_STATE_TONES: Record<string, SemanticTone> = {
  Running: "good",
  NeedsLogin: "bad",
  NeedsMachineAuth: "bad",
  Starting: "medium",
};

export function StatusDot({
  tone = "neutral",
  className,
}: {
  tone?: SemanticTone;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn("inline-block size-2 shrink-0 rounded-full", TONE_DOT_CLASSES[tone], className)}
    />
  );
}

export function ToneBadge({
  tone = "neutral",
  children,
  className,
}: {
  tone?: SemanticTone;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Badge
      variant="outline"
      className={cn("font-semibold", TONE_BADGE_CLASSES[tone], className)}
    >
      {children}
    </Badge>
  );
}

export function ToolSection({
  title,
  children,
  className,
}: {
  title: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("flex flex-col gap-2", className)}>
      <h2 className="px-1 text-xs leading-4 font-semibold tracking-[0.06em] text-muted-foreground uppercase">
        {title}
      </h2>
      {children}
    </section>
  );
}

export function ToolListSurface({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "divide-y divide-border/60 overflow-hidden rounded-3xl border border-border bg-card text-card-foreground",
        className,
      )}
    >
      {children}
    </div>
  );
}

function DataRow({
  label,
  value,
  mono = false,
  ltr = false,
  className,
}: {
  label: ReactNode;
  value: ReactNode;
  mono?: boolean;
  ltr?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex min-h-11 items-center justify-between gap-4 px-4 py-2.5 text-sm",
        className,
      )}
    >
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span
        className={cn(
          "min-w-0 text-end font-semibold break-all text-foreground",
          mono && "tabular-mono",
        )}
      >
        {ltr ? <bdi dir="ltr">{value}</bdi> : value}
      </span>
    </div>
  );
}

export function ToolsPageHeader({ title, actions }: { title: string; actions?: ReactNode }) {
  const { t } = useI18n();
  return (
    <PageHeader
      title={title}
      actions={actions}
      back={{ label: t("Tools"), onClick: () => navigate("tools") }}
    />
  );
}

export function ToolDeviceRow({
  statusTone,
  title,
  badges,
  subtitle,
  error,
  onClick,
  chevron = false,
  action,
  className,
  ...rest
}: {
  statusTone?: SemanticTone;
  title: ReactNode;
  badges?: ReactNode;
  subtitle?: ReactNode;
  error?: ReactNode;
  onClick?: () => void;
  chevron?: boolean;
  action?: ReactNode;
} & Omit<ComponentPropsWithoutRef<"div">, "title" | "onClick" | "children">) {
  const body = (
    <>
      <StatusDot tone={statusTone} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <bdi className="min-w-0 truncate text-sm font-semibold text-foreground">{title}</bdi>
          {badges}
        </div>
        {subtitle && (
          <div className="mt-0.5 truncate text-xs text-muted-foreground tabular-mono">
            <bdi dir="ltr">{subtitle}</bdi>
          </div>
        )}
        {error && <div className="mt-1 text-xs break-words text-destructive">{error}</div>}
      </div>
      {chevron && (
        <ChevronRight className="size-4 shrink-0 text-muted-foreground/70 rtl:rotate-180" />
      )}
    </>
  );

  return (
    <div
      className={cn("flex items-center transition-colors", action && "gap-1 pe-2", className)}
      {...rest}
    >
      {onClick ? (
        <button
          type="button"
          onClick={onClick}
          className="flex min-w-0 flex-1 items-center gap-3 px-4 py-3 text-start transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none active:bg-muted/70"
        >
          {body}
        </button>
      ) : (
        <div className="flex min-w-0 flex-1 items-center gap-3 px-4 py-3 text-start">{body}</div>
      )}
      {action}
    </div>
  );
}

function ToolNavRow({
  icon,
  title,
  badge,
  onClick,
}: {
  icon: ReactNode;
  title: ReactNode;
  badge?: ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center gap-3 px-4 py-3 text-start transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none active:bg-muted/70"
    >
      <span className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground">
        {icon}
      </span>
      <span className="min-w-0 flex-1 truncate text-sm font-normal text-foreground">
        {title}
      </span>
      {badge && <div className="flex shrink-0 items-center gap-1.5">{badge}</div>}
      <ChevronRight className="size-4 shrink-0 text-muted-foreground/70 rtl:rotate-180" />
    </button>
  );
}

export function ToolsView() {
  const api = useApi();
  const { t } = useI18n();
  const serviceStatus = useStream(api.serviceStatus);
  const started = serviceStatus.data.status?.status === ServiceStatus_Type.STARTED;

  return (
    <div className="flex w-full flex-col gap-6">
      <PageHeader title={t("Tools")} />
      <div className="flex flex-col gap-6">
        {started && <EndpointRows />}
        {started && <UsbipServerRows />}
        <ToolSection title={t("Network")}>
          <ToolListSurface>
            <ToolNavRow
              icon={<Activity className="size-4" />}
              title={t("Network Quality")}
              onClick={() => navigate("tools/network-quality")}
            />
            <ToolNavRow
              icon={<ArrowLeftRight className="size-4" />}
              title={t("STUN Test")}
              onClick={() => navigate("tools/stun")}
            />
          </ToolListSurface>
        </ToolSection>
      </div>
    </div>
  );
}

function EndpointRows() {
  const api = useApi();
  const { t } = useI18n();
  const tailscale = useStream(api.tailscale);
  const supportsVPN = useSupportsCapability("openVpnAndOpenConnect");
  const endpoints = tailscale.data.loaded ? tailscale.data.endpoints : [];
  const tailscaleRows = endpoints.map((endpoint) => (
    <TailscaleEndpointRow
      key={`tailscale/${endpoint.endpointTag}`}
      endpoint={endpoint}
      title={
        endpoints.length > 1 && endpoint.endpointTag !== ""
          ? t("Tailscale: {tag}", { tag: endpoint.endpointTag })
          : "Tailscale"
      }
    />
  ));
  if (!supportsVPN) {
    return <EndpointsSection rows={tailscaleRows} />;
  }
  return <OpenVPNAndOpenConnectEndpointRows tailscaleRows={tailscaleRows} />;
}

function OpenVPNAndOpenConnectEndpointRows({ tailscaleRows }: { tailscaleRows: ReactNode[] }) {
  const api = useApi();
  const openConnect = useStream(api.openConnect);
  const openVPN = useStream(api.openVPN);
  const [selected, setSelected] = useState<{
    kind: "openconnect" | "openvpn";
    tag: string;
  } | null>(null);

  const tunnelItems = useMemo<TunnelEndpointSelection[]>(
    () => [
      ...openConnect.data.endpoints.map(
        (endpoint): TunnelEndpointSelection => ({
          kind: "openconnect",
          endpoint,
          title: tunnelEndpointTitle(
            "OpenConnect",
            endpoint.endpointTag,
            openConnect.data.endpoints.length,
          ),
        }),
      ),
      ...openVPN.data.endpoints.map(
        (endpoint): TunnelEndpointSelection => ({
          kind: "openvpn",
          endpoint,
          title: tunnelEndpointTitle("OpenVPN", endpoint.endpointTag, openVPN.data.endpoints.length),
        }),
      ),
    ],
    [openConnect.data.endpoints, openVPN.data.endpoints],
  );

  const activeSelection = useMemo(
    () =>
      selected === null
        ? null
        : (tunnelItems.find(
            (item) => item.kind === selected.kind && item.endpoint.endpointTag === selected.tag,
          ) ?? null),
    [selected, tunnelItems],
  );

  useEffect(() => {
    if (selected !== null && activeSelection === null) {
      setSelected(null);
    }
  }, [selected, activeSelection]);

  const rows = [
    ...tailscaleRows,
    ...tunnelItems.map((item) => (
      <TunnelEndpointRow
        key={`${item.kind}/${item.endpoint.endpointTag}`}
        title={item.title}
        state={item.endpoint.state}
        stateText={item.endpoint.stateText}
        onClick={() => setSelected({ kind: item.kind, tag: item.endpoint.endpointTag })}
      />
    )),
  ];

  return (
    <>
      <EndpointsSection rows={rows} />
      <TunnelEndpointDetailDialog
        selection={activeSelection}
        onClose={() => setSelected(null)}
      />
    </>
  );
}

function EndpointsSection({ rows }: { rows: ReactNode[] }) {
  const { t } = useI18n();
  if (rows.length === 0) {
    return null;
  }
  return (
    <ToolSection title={t("Endpoints")}>
      <ToolListSurface>{rows}</ToolListSurface>
    </ToolSection>
  );
}

function TunnelEndpointRow({
  title,
  state,
  stateText,
  onClick,
}: {
  title: string;
  state: string;
  stateText: string;
  onClick: () => void;
}) {
  const tone = TUNNEL_STATE_TONES[state] ?? "neutral";
  return (
    <ToolNavRow
      icon={<Route className="size-4" />}
      title={title}
      badge={
        stateText !== "" ? (
          <ToneBadge tone={tone}>
            <StatusDot tone={tone} className="size-1.5" />
            {stateText}
          </ToneBadge>
        ) : undefined
      }
      onClick={onClick}
    />
  );
}

function TailscaleEndpointRow({
  endpoint,
  title,
}: {
  endpoint: TailscaleEndpointStatus;
  title: string;
}) {
  const api = useApi();
  const supportsTaildrop = useSupportsCapability("taildrop");
  const unreadCount = supportsTaildrop ? endpoint.unreadFileCount : 0;
  const hasFailedSend = useTaildropSendSessions(api, endpoint.endpointTag).some(
    (session) => session.error !== "",
  );
  const stateTone = TAILSCALE_STATE_TONES[endpoint.backendState] ?? "neutral";

  return (
    <ToolNavRow
      icon={<Globe className="size-4" />}
      title={title}
      badge={
        <>
          {endpoint.stateText !== "" && (
            <ToneBadge tone={stateTone}>
              <StatusDot tone={stateTone} className="size-1.5" />
              {endpoint.stateText}
            </ToneBadge>
          )}
          {hasFailedSend ? (
            <Badge variant="destructive" className="h-5 min-w-5 px-1.5 tabular-mono">
              !
            </Badge>
          ) : unreadCount > 0 ? (
            <Badge variant="default" className="h-5 min-w-5 px-1.5 tabular-mono">
              {unreadCount}
            </Badge>
          ) : null}
        </>
      }
      onClick={() => navigate(`tools/tailscale/${encodeURIComponent(endpoint.endpointTag)}`)}
    />
  );
}

function UsbipServerRows() {
  const supported = useSupportsCapability("usbip");
  if (!supported) {
    return null;
  }
  return <UsbipServerRowsContent />;
}

function UsbipServerRowsContent() {
  const api = useApi();
  const { t } = useI18n();
  const usbip = useStream(api.usbip);
  const servers = usbip.data.servers;
  if (!usbip.data.loaded || servers.length === 0) {
    return null;
  }
  return (
    <ToolSection title={t("Services")}>
      <ToolListSurface>
        {servers.map((server) => (
          <ToolNavRow
            key={server.serverTag}
            icon={<Usb className="size-4" />}
            title={
              servers.length > 1 && server.serverTag !== ""
                ? t("USB/IP: {tag}", { tag: server.serverTag })
                : t("USB/IP")
            }
            badge={
              server.devices.length > 0 ? (
                <Badge variant="secondary" className="tabular-mono">
                  {server.devices.length}
                </Badge>
              ) : undefined
            }
            onClick={() => navigate(`tools/usbip/${encodeURIComponent(server.serverTag)}`)}
          />
        ))}
      </ToolListSurface>
    </ToolSection>
  );
}

function encodeOutboundSelectValue(tag: string): string {
  return tag === "" ? DEFAULT_OUTBOUND_VALUE : `tag:${tag}`;
}

function decodeOutboundSelectValue(value: string): string {
  return value === DEFAULT_OUTBOUND_VALUE ? "" : value.slice(4);
}

function OutboundSelectField({
  value,
  onChange,
  disabled,
}: {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  const api = useApi();
  const { t } = useI18n();
  const id = useId();
  const outbounds = useStream(api.outbounds);

  useEffect(() => {
    if (
      value !== "" &&
      outbounds.data.loaded &&
      !outbounds.data.outbounds.some((outbound) => outbound.tag === value)
    ) {
      onChange("");
    }
  }, [value, outbounds.data.loaded, outbounds.data.outbounds, onChange]);

  const hasSelectedOutbound =
    value === "" || outbounds.data.outbounds.some((outbound) => outbound.tag === value);

  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{t("Outbound")}</Label>
      <Select
        width="full"
        value={encodeOutboundSelectValue(hasSelectedOutbound ? value : "")}
        onValueChange={(next) => onChange(decodeOutboundSelectValue(next))}
        disabled={disabled}
      >
        <SelectTrigger id={id}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={DEFAULT_OUTBOUND_VALUE}>{t("sing-box default")}</SelectItem>
          {outbounds.data.outbounds.map((outbound) => {
            const meta = [
              proxyDisplayType(outbound.type),
              outbound.urlTestDelay > 0 ? `${outbound.urlTestDelay}ms` : "",
            ]
              .filter(Boolean)
              .join(" · ");
            return (
              <SelectItem key={outbound.tag} value={encodeOutboundSelectValue(outbound.tag)}>
                <span className="flex min-w-0 items-center gap-1.5">
                  <bdi className="block min-w-0 truncate">{outbound.tag}</bdi>
                  {meta ? (
                    <span dir="ltr" className="shrink-0 text-xs text-muted-foreground tabular-mono">
                      {meta}
                    </span>
                  ) : null}
                </span>
              </SelectItem>
            );
          })}
        </SelectContent>
      </Select>
    </div>
  );
}

function AccuracyBadge({ accuracy }: { accuracy: number }) {
  const { t } = useI18n();
  switch (accuracy) {
    case 2:
      return <ToneBadge tone="good">{t("High")}</ToneBadge>;
    case 1:
      return <ToneBadge tone="medium">{t("Medium")}</ToneBadge>;
    default:
      return <ToneBadge tone="bad">{t("Low")}</ToneBadge>;
  }
}

function ResultValue({
  pending,
  value,
  badge,
}: {
  pending: boolean;
  value: string;
  badge: ReactNode;
}) {
  return (
    <span className="inline-flex items-center justify-end gap-2">
      {pending && <Loader2 className="size-3.5 animate-spin text-muted-foreground" />}
      <span dir="ltr" className="tabular-mono">
        {value}
      </span>
      {badge}
    </span>
  );
}

export function NetworkQualityView() {
  const api = useApi();
  const { t } = useI18n();
  const configUrlId = useId();
  const maxRuntimeId = useId();
  const serialId = useId();
  const http3Id = useId();
  const [configURL, setConfigURL] = useState(NETWORK_QUALITY_DEFAULT_URL);
  const [outboundTag, setOutboundTag] = useState("");
  const [serial, setSerial] = useState(false);
  const [http3, setHttp3] = useState(false);
  const [maxRuntime, setMaxRuntime] = useState(20);
  const [progress, setProgress] = useState<NetworkQualityTestProgress | null>(null);
  const { running, error, reportError, start: startAction, stop } = useStreamingAction();

  const start = () =>
    startAction(async (signal) => {
      setProgress(null);
      const updates = api.client.startNetworkQualityTest(
        {
          configURL,
          outboundTag,
          serial,
          http3,
          maxRuntimeSeconds: maxRuntime,
        },
        { signal },
      );
      for await (const update of updates) {
        setProgress(update);
        if (update.error !== "") {
          reportError(update.error);
        }
      }
    });

  const finished = progress?.isFinal ?? false;
  const phase = progress?.phase ?? 0;
  const hasNetworkMetrics =
    progress !== null &&
    (progress.idleLatencyMs > 0 ||
      progress.downloadCapacity > 0n ||
      progress.uploadCapacity > 0n ||
      progress.downloadRPM > 0 ||
      progress.uploadRPM > 0);
  const showNetworkRows = progress !== null && (error === "" || hasNetworkMetrics);

  return (
    <div className="flex w-full flex-col gap-6">
      <ToolsPageHeader title={t("Network Quality")} />
      <div className="flex flex-col gap-4">
        <Card size="sm">
          <CardContent>
            <form
              className="flex flex-col gap-4"
              onSubmit={(event) => {
                event.preventDefault();
                if (!running) {
                  start();
                }
              }}
            >
              <div className="flex flex-col gap-2">
                <Label htmlFor={configUrlId}>{t("Configuration URL")}</Label>
                <Input
                  id={configUrlId}
                  dir="ltr"
                  value={configURL}
                  onChange={(event) => setConfigURL(event.target.value)}
                  disabled={running}
                />
              </div>

              <OutboundSelectField
                value={outboundTag}
                onChange={setOutboundTag}
                disabled={running}
              />

              <div className="flex flex-col gap-2">
                <Label htmlFor={maxRuntimeId}>{t("Max runtime")}</Label>
                <Select
                  width="full"
                  value={String(maxRuntime)}
                  onValueChange={(value) => setMaxRuntime(Number(value))}
                  disabled={running}
                >
                  <SelectTrigger id={maxRuntimeId}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {[20, 30, 60].map((count) => (
                      <SelectItem key={count} value={String(count)}>
                        {t("{count} seconds", { count })}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="flex flex-col gap-3 pt-1">
                <div className="flex items-center justify-between gap-4">
                  <Label htmlFor={serialId}>{t("Serial")}</Label>
                  <Switch
                    id={serialId}
                    checked={serial}
                    onCheckedChange={setSerial}
                    disabled={running}
                  />
                </div>
                <div className="flex items-center justify-between gap-4">
                  <Label htmlFor={http3Id}>HTTP/3</Label>
                  <Switch
                    id={http3Id}
                    checked={http3}
                    onCheckedChange={setHttp3}
                    disabled={running}
                  />
                </div>
              </div>

              <div className="flex flex-col gap-2 pt-1">
                {running ? (
                  <Button type="button" variant="destructive" className="w-full" onClick={stop}>
                    <Square className="size-3.5" />
                    {t("Cancel test")}
                  </Button>
                ) : (
                  <Button type="submit" className="w-full">
                    <Play className="size-3.5" />
                    {t("Start test")}
                  </Button>
                )}
              </div>
            </form>
          </CardContent>
        </Card>

        {(running || progress !== null || error !== "") && (
          <Card size="sm">
            <CardHeader className="border-b border-border/50">
              <CardTitle>{t("Results")}</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-3 px-0 group-data-[size=sm]/card:px-0">
              {error !== "" && (
                <div className="px-4">
                  <Alert variant="destructive">
                    <AlertTriangle className="size-4" />
                    <AlertDescription className="break-words text-destructive">
                      {error}
                    </AlertDescription>
                  </Alert>
                </div>
              )}
              {showNetworkRows && (
                <div className="divide-y divide-border/50">
                  <DataRow
                    label={t("Idle latency")}
                    value={progress.idleLatencyMs > 0 ? `${progress.idleLatencyMs} ms` : "-"}
                    mono
                    ltr
                  />
                  <DataRow
                    label={t("Download")}
                    value={
                      <ResultValue
                        pending={running && !finished && phase === 1}
                        value={
                          progress.downloadCapacity > 0n
                            ? formatBitrate(progress.downloadCapacity)
                            : "-"
                        }
                        badge={
                          finished && progress.downloadCapacity > 0n ? (
                            <AccuracyBadge accuracy={progress.downloadCapacityAccuracy} />
                          ) : null
                        }
                      />
                    }
                  />
                  <DataRow
                    label={t("Upload")}
                    value={
                      <ResultValue
                        pending={running && !finished && phase === 2}
                        value={
                          progress.uploadCapacity > 0n
                            ? formatBitrate(progress.uploadCapacity)
                            : "-"
                        }
                        badge={
                          finished && progress.uploadCapacity > 0n ? (
                            <AccuracyBadge accuracy={progress.uploadCapacityAccuracy} />
                          ) : null
                        }
                      />
                    }
                  />
                  <DataRow
                    label={t("Download RPM")}
                    value={
                      <ResultValue
                        pending={running && !finished && phase === 1}
                        value={progress.downloadRPM > 0 ? String(progress.downloadRPM) : "-"}
                        badge={
                          finished && progress.downloadRPM > 0 ? (
                            <AccuracyBadge accuracy={progress.downloadRPMAccuracy} />
                          ) : null
                        }
                      />
                    }
                  />
                  <DataRow
                    label={t("Upload RPM")}
                    value={
                      <ResultValue
                        pending={running && !finished && phase === 2}
                        value={progress.uploadRPM > 0 ? String(progress.uploadRPM) : "-"}
                        badge={
                          finished && progress.uploadRPM > 0 ? (
                            <AccuracyBadge accuracy={progress.uploadRPMAccuracy} />
                          ) : null
                        }
                      />
                    }
                  />
                  <DataRow
                    label={t("Elapsed")}
                    value={`${(Number(progress.elapsedMs) / 1000).toFixed(1)}s`}
                    mono
                    ltr
                  />
                </div>
              )}
              {!progress && running && (
                <div className="flex items-center gap-2 px-4 py-1 text-sm text-muted-foreground">
                  <Loader2 className="size-4 animate-spin" />
                  <span>{t("Fetching configuration...")}</span>
                </div>
              )}
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}

export function STUNTestView() {
  const api = useApi();
  const { t } = useI18n();
  const serverId = useId();
  const [server, setServer] = useState(STUN_DEFAULT_SERVER);
  const [outboundTag, setOutboundTag] = useState("");
  const [progress, setProgress] = useState<STUNTestProgress | null>(null);
  const { running, error, reportError, start: startAction, stop } = useStreamingAction();

  const start = () =>
    startAction(async (signal) => {
      setProgress(null);
      const updates = api.client.startSTUNTest({ server, outboundTag }, { signal });
      for await (const update of updates) {
        setProgress(update);
        if (update.error !== "") {
          reportError(update.error);
        }
      }
    });

  const stunHasResults =
    progress !== null &&
    (progress.externalAddr !== "" || progress.natMapping > 0 || progress.natFiltering > 0);
  const showStunRows = progress !== null && (error === "" || stunHasResults);

  return (
    <div className="flex w-full flex-col gap-6">
      <ToolsPageHeader title={t("STUN Test")} />
      <div className="flex flex-col gap-4">
        <Card size="sm">
          <CardContent>
            <form
              className="flex flex-col gap-4"
              onSubmit={(event) => {
                event.preventDefault();
                if (!running) {
                  start();
                }
              }}
            >
              <div className="flex flex-col gap-2">
                <Label htmlFor={serverId}>{t("Server")}</Label>
                <Input
                  id={serverId}
                  dir="ltr"
                  value={server}
                  onChange={(event) => setServer(event.target.value)}
                  disabled={running}
                />
              </div>

              <OutboundSelectField
                value={outboundTag}
                onChange={setOutboundTag}
                disabled={running}
              />

              <div className="flex flex-col gap-2 pt-1">
                {running ? (
                  <Button type="button" variant="destructive" className="w-full" onClick={stop}>
                    <Square className="size-3.5" />
                    {t("Cancel test")}
                  </Button>
                ) : (
                  <Button type="submit" className="w-full">
                    <Play className="size-3.5" />
                    {t("Start test")}
                  </Button>
                )}
              </div>
            </form>
          </CardContent>
        </Card>

        {(running || progress !== null || error !== "") && (
          <Card size="sm">
            <CardHeader className="border-b border-border/50">
              <CardTitle>{t("Results")}</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-3 px-0 group-data-[size=sm]/card:px-0">
              {error !== "" && (
                <div className="px-4">
                  <Alert variant="destructive">
                    <AlertTriangle className="size-4" />
                    <AlertDescription className="break-words text-destructive">
                      {error}
                    </AlertDescription>
                  </Alert>
                </div>
              )}
              {showStunRows && (
                <div className="divide-y divide-border/50">
                  <DataRow
                    label={t("External address")}
                    value={progress.externalAddr || "-"}
                    mono
                    ltr
                  />
                  <DataRow
                    label={t("Latency")}
                    value={progress.latencyMs > 0 ? `${progress.latencyMs} ms` : "-"}
                    mono
                    ltr
                  />
                  {progress.isFinal && !progress.natTypeSupported ? (
                    <DataRow label={t("NAT type detection")} value={t("Not supported by server")} />
                  ) : (
                    <>
                      <DataRow
                        label={t("NAT mapping")}
                        value={
                          progress.natMapping > 0 ? (
                            <ToneBadge tone={natMappingTone(progress.natMapping)}>
                              {natMappingDescription(progress.natMapping)}
                            </ToneBadge>
                          ) : running ? (
                            <Loader2 className="size-4 animate-spin text-muted-foreground" />
                          ) : (
                            "-"
                          )
                        }
                      />
                      <DataRow
                        label={t("NAT filtering")}
                        value={
                          progress.natFiltering > 0 ? (
                            <ToneBadge tone={natFilteringTone(progress.natFiltering)}>
                              {natFilteringDescription(progress.natFiltering)}
                            </ToneBadge>
                          ) : running ? (
                            <Loader2 className="size-4 animate-spin text-muted-foreground" />
                          ) : (
                            "-"
                          )
                        }
                      />
                    </>
                  )}
                </div>
              )}
              {!progress && running && (
                <div className="flex items-center gap-2 px-4 py-1 text-sm text-muted-foreground">
                  <Loader2 className="size-4 animate-spin" />
                  <span>{t("Binding...")}</span>
                </div>
              )}
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
