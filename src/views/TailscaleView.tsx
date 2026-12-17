import { useCallback, useEffect, useMemo, useState, type DragEvent, type ReactNode } from "react";
import {
  Check,
  ChevronRight,
  Download,
  ExternalLink,
  Globe,
  Laptop,
  Loader2,
  LogOut,
  MoreHorizontal,
  Pencil,
  Play,
  Power,
  QrCode,
  Route,
  Square,
  Terminal,
  Upload,
} from "lucide-react";

import { formatRelativeTime, isHttpUrl } from "@/api/format";
import { useStream } from "@/api/stream";
import { useSupportsCapability } from "@/app/capabilities";
import { navigate, useApi, useNow } from "@/app/context";
import { showError } from "@/app/errorStore";
import { useStreamingAction } from "@/app/hooks";
import { useI18n, type Translate } from "@/app/i18n";
import { CopyButton } from "@/components/shared/CopyButton";
import {
  DetailDialog,
  DetailFieldSection,
  DetailRow,
  DetailSection,
  DetailStatusBadge,
  useRetainedValue,
  useScopedDetailKey,
  type DetailField,
} from "@/components/shared/DetailDialog";
import { QRCode } from "@/components/shared/QRCode";
import { SearchInput } from "@/components/shared/SearchInput";
import { Sparkline } from "@/components/shared/Sparkline";
import { StreamStates } from "@/components/shared/StreamBanner";
import { useTailscaleSSH } from "@/components/shared/TailscaleSSHConnect";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useViewport } from "@/hooks/useViewport";
import type {
  TailscaleEndpointStatus,
  TailscalePeer,
  TailscalePingResponse,
} from "@/gen/daemon/started_service_pb";
import { useTaildropSendSessions } from "@/lib/taildropSend";
import { allPeers, peerDisplayName } from "@/lib/tailscale";
import { loadSSHPrefs, peerSSHAvailable } from "@/lib/tailscaleSSH";
import { cn } from "@/lib/utils";
import { taildropPath, useTaildropSend } from "./TaildropView";
import {
  StatusDot,
  ToneBadge,
  ToolListSurface,
  ToolSection,
  ToolsPageHeader,
  type SemanticTone,
} from "./ToolsView";

const BACKEND_STATE_TONES: Record<string, SemanticTone> = {
  Running: "good",
  NeedsLogin: "bad",
  NeedsMachineAuth: "bad",
  Starting: "medium",
};

export function TailscaleEndpointView(props: { tag: string }) {
  const api = useApi();
  const { t } = useI18n();
  const tailscale = useStream(api.tailscale);
  const [peerDetail, setPeerDetail] = useScopedDetailKey(props.tag);
  const [confirmingLogout, setConfirmingLogout] = useState(false);
  const [exitPickerOpen, setExitPickerOpen] = useState(false);
  const [authQROpen, setAuthQROpen] = useState(false);
  const taildropSupported = useSupportsCapability("taildrop");
  const taildrop = useTaildropSend(props.tag);
  const ssh = useTailscaleSSH(props.tag);
  const taildropSessions = useTaildropSendSessions(api, props.tag);
  const taildropSending = taildropSessions.length > 0;
  const taildropFailed = taildropSessions.some((session) => session.error !== "");

  const endpoint = tailscale.data.endpoints.find((entry) => entry.endpointTag === props.tag);

  useEffect(() => {
    if (!endpoint?.authURL) {
      setAuthQROpen(false);
    }
  }, [endpoint?.authURL]);

  const peers = allPeers(endpoint);
  const exitNodeCandidates = peers.filter((peer) => peer.exitNodeOption);
  const running = endpoint?.backendState === "Running";
  const detailPeer =
    peerDetail === "self"
      ? endpoint?.self
      : peerDetail !== null
        ? peers.find((peer) => peer.stableID === peerDetail)
        : undefined;

  const canSendFiles = useCallback(
    (peer: TailscalePeer) =>
      taildropSupported &&
      endpoint !== undefined &&
      endpoint.canShareFiles &&
      peer.online &&
      peer.canReceiveFiles,
    [taildropSupported, endpoint],
  );

  const activeDetail = useMemo(
    () =>
      endpoint && detailPeer && peerDetail !== null
        ? {
            endpoint,
            peer: detailPeer,
            isSelf: peerDetail === "self",
            canSendFiles: peerDetail !== "self" && canSendFiles(detailPeer),
          }
        : null,
    [endpoint, detailPeer, peerDetail, canSendFiles],
  );

  const hasActiveDetail = activeDetail !== null;

  useEffect(() => {
    if (peerDetail !== null && !hasActiveDetail) {
      setPeerDetail(null);
    }
  }, [peerDetail, hasActiveDetail, setPeerDetail]);

  const canLogout = activeDetail !== null && activeDetail.isSelf && !activeDetail.endpoint.keyAuth;

  useEffect(() => {
    if (!canLogout) {
      setConfirmingLogout(false);
    }
  }, [canLogout]);

  const displayDetail = useRetainedValue(activeDetail);
  const displayCanLogout =
    displayDetail !== null && displayDetail.isSelf && !displayDetail.endpoint.keyAuth;
  const displayCanSSH =
    displayDetail !== null && !displayDetail.isSelf && peerSSHAvailable(displayDetail.peer);
  const displaySSHRemembered =
    displayCanSSH && (loadSSHPrefs()[displayDetail.peer.stableID]?.remember ?? false);

  return (
    <div className="flex w-full flex-col gap-6">
      <ToolsPageHeader
        title={
          tailscale.data.endpoints.length > 1 && props.tag !== ""
            ? t("Tailscale: {tag}", { tag: props.tag })
            : "Tailscale"
        }
      />

      <StreamStates
        snapshot={tailscale}
        loaded={tailscale.data.loaded}
        empty={!endpoint}
        emptyIcon={Globe}
        emptyMessage={t("Endpoint not found")}
      />

      {endpoint && (
        <div className="flex flex-col gap-6">
          <StatusSection
            endpoint={endpoint}
            hasExitNodes={exitNodeCandidates.length > 0}
            hasTaildrop={taildropSupported}
            hasSending={taildropSending}
            hasFailedSend={taildropFailed}
            onShowSelf={() => setPeerDetail("self")}
            onOpenExitPicker={() => setExitPickerOpen(true)}
            onOpenAuthQR={() => setAuthQROpen(true)}
            onOpenTaildrop={() => navigate(taildropPath(props.tag))}
          />

          {running && peers.length > 0 && (
            <PeerSections
              endpoint={endpoint}
              canSendFiles={canSendFiles}
              onShowPeer={setPeerDetail}
              onSendFiles={taildrop.send}
              onConnectSSH={ssh.connect}
            />
          )}
        </div>
      )}

      <DetailDialog
        open={activeDetail !== null}
        onOpenChange={(open) => {
          if (!open) {
            setPeerDetail(null);
          }
        }}
        title={displayDetail ? peerDisplayName(displayDetail.peer) : ""}
        badge={
          displayDetail ? (
            <DetailStatusBadge tone={displayDetail.peer.online ? "good" : "neutral"}>
              {displayDetail.peer.online ? t("Connected") : t("Not connected")}
            </DetailStatusBadge>
          ) : undefined
        }
        footer={
          displayCanLogout || displayCanSSH ? (
            <>
              {displayCanSSH && displayDetail ? (
                <>
                  <Button
                    type="button"
                    className="w-full"
                    onClick={() => {
                      const peer = displayDetail.peer;
                      setPeerDetail(null);
                      ssh.connect(peer);
                    }}
                  >
                    <Terminal className="size-4" />
                    <span>{t("Connect via SSH")}</span>
                  </Button>
                  {displaySSHRemembered && (
                    <Button
                      type="button"
                      variant="outline"
                      className="w-full"
                      onClick={() => {
                        const peer = displayDetail.peer;
                        setPeerDetail(null);
                        ssh.prompt(peer);
                      }}
                    >
                      <Pencil className="size-4" />
                      <span>{t("Edit SSH Configuration")}</span>
                    </Button>
                  )}
                </>
              ) : null}
              {displayCanLogout ? (
                <Button
                  type="button"
                  variant="destructive"
                  className="w-full"
                  onClick={() => {
                    if (canLogout) {
                      setConfirmingLogout(true);
                    }
                  }}
                >
                  <LogOut className="size-4" />
                  <span>{t("Log out")}</span>
                </Button>
              ) : null}
            </>
          ) : undefined
        }
      >
        {displayDetail ? (
          <PeerDetailBody
            key={`${displayDetail.endpoint.endpointTag}:${displayDetail.isSelf ? "self" : displayDetail.peer.stableID}`}
            active={activeDetail !== null}
            endpoint={displayDetail.endpoint}
            peer={displayDetail.peer}
            isSelf={displayDetail.isSelf}
            onPickFiles={
              displayDetail.canSendFiles
                ? () => {
                    if (activeDetail?.canSendFiles) {
                      taildrop.pick(activeDetail.peer);
                    }
                  }
                : undefined
            }
            onDropFiles={
              displayDetail.canSendFiles
                ? (files) => {
                    if (activeDetail?.canSendFiles) {
                      taildrop.send(activeDetail.peer, files);
                    }
                  }
                : undefined
            }
          />
        ) : null}
      </DetailDialog>

      <AlertDialog open={confirmingLogout && canLogout} onOpenChange={setConfirmingLogout}>
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>{t("Log out")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("Log out from this Tailscale network?")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (!canLogout || !activeDetail) {
                  return;
                }
                void api.tailscaleLogout(activeDetail.endpoint.endpointTag).catch(showError);
                setConfirmingLogout(false);
                setPeerDetail(null);
              }}
            >
              {t("Log out")}
            </AlertDialogAction>
            <AlertDialogCancel>{t("Cancel")}</AlertDialogCancel>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {endpoint && (
        <ExitNodeDialog
          open={exitPickerOpen}
          onOpenChange={setExitPickerOpen}
          endpoint={endpoint}
          candidates={exitNodeCandidates}
        />
      )}

      {endpoint && endpoint.authURL !== "" && (
        <AuthQRDialog
          open={authQROpen}
          onOpenChange={setAuthQROpen}
          authURL={endpoint.authURL}
        />
      )}

      {taildrop.element}
      {ssh.element}
    </div>
  );
}

function taildropLineValue(
  endpoint: TailscaleEndpointStatus,
  sending: boolean,
  t: Translate,
): string {
  if (endpoint.waitingFileCount === 1) {
    return t("1 file");
  }
  if (endpoint.waitingFileCount > 1) {
    return t("{count} files", { count: endpoint.waitingFileCount });
  }
  if (endpoint.receivingFileCount > 0) {
    return t("Receive");
  }
  return sending ? t("Send") : "";
}

function StatusRow({
  icon,
  label,
  value,
  chevron = false,
  onClick,
  href,
}: {
  icon: ReactNode;
  label: ReactNode;
  value?: ReactNode;
  chevron?: boolean;
  onClick?: () => void;
  href?: string;
}) {
  const content = (
    <>
      <span className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground">
        {icon}
      </span>
      <span className="min-w-0 flex-1 truncate text-sm font-normal text-foreground">
        {label}
      </span>
      {value !== undefined && value !== null && value !== "" && (
        <span className="flex shrink-0 items-center gap-2 text-sm text-muted-foreground">
          {value}
        </span>
      )}
      {chevron && (
        <ChevronRight className="size-4 shrink-0 text-muted-foreground/70 rtl:rotate-180" />
      )}
      {href && <ExternalLink className="size-4 shrink-0 text-muted-foreground/70" />}
    </>
  );

  const rowClass =
    "flex w-full items-center gap-3 px-4 py-3 text-start transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none active:bg-muted/70";

  if (href) {
    return (
      <a href={href} target="_blank" rel="noreferrer" className={rowClass}>
        {content}
      </a>
    );
  }

  if (onClick) {
    return (
      <button type="button" onClick={onClick} className={rowClass}>
        {content}
      </button>
    );
  }

  return <div className="flex w-full items-center gap-3 px-4 py-3 text-start">{content}</div>;
}

function StatusSection({
  endpoint,
  hasExitNodes,
  hasTaildrop,
  hasSending,
  hasFailedSend,
  onShowSelf,
  onOpenExitPicker,
  onOpenAuthQR,
  onOpenTaildrop,
}: {
  endpoint: TailscaleEndpointStatus;
  hasExitNodes: boolean;
  hasTaildrop: boolean;
  hasSending: boolean;
  hasFailedSend: boolean;
  onShowSelf: () => void;
  onOpenExitPicker: () => void;
  onOpenAuthQR: () => void;
  onOpenTaildrop: () => void;
}) {
  const { t } = useI18n();
  const running = endpoint.backendState === "Running";
  const stateTone = BACKEND_STATE_TONES[endpoint.backendState] ?? "neutral";

  return (
    <ToolSection title={t("Status")}>
      <ToolListSurface>
        <StatusRow
          icon={<Power className="size-4" />}
          label={t("State")}
          value={
            <ToneBadge tone={stateTone}>
              <StatusDot tone={stateTone} className="size-1.5" />
              {endpoint.stateText}
            </ToneBadge>
          }
        />

        {running && endpoint.self && (
          <StatusRow
            icon={<Laptop className="size-4" />}
            label={t("This device")}
            value={peerDisplayName(endpoint.self)}
            chevron
            onClick={onShowSelf}
          />
        )}

        {running && hasExitNodes && (
          <StatusRow
            icon={<Route className="size-4" />}
            label={t("Exit node")}
            value={endpoint.exitNode ? peerDisplayName(endpoint.exitNode) : t("Disabled")}
            chevron
            onClick={onOpenExitPicker}
          />
        )}

        {running &&
          hasTaildrop &&
          (endpoint.waitingFileCount > 0 || endpoint.receivingFileCount > 0 || hasSending) && (
            <StatusRow
              icon={<Download className="size-4" />}
              label="Taildrop"
              value={
                hasFailedSend ? (
                  <Badge variant="destructive" className="h-5 min-w-5 px-1.5 tabular-mono">
                    !
                  </Badge>
                ) : (
                  taildropLineValue(endpoint, hasSending, t)
                )
              }
              chevron
              onClick={onOpenTaildrop}
            />
          )}

        {endpoint.authURL !== "" && (
          <>
            {isHttpUrl(endpoint.authURL) && (
              <StatusRow
                icon={<ExternalLink className="size-4" />}
                label={t("Open auth URL")}
                href={endpoint.authURL}
              />
            )}
            <StatusRow
              icon={<QrCode className="size-4" />}
              label={t("Show auth URL QR code")}
              onClick={onOpenAuthQR}
            />
          </>
        )}
      </ToolListSurface>
    </ToolSection>
  );
}

function AuthQRDialog({
  open,
  onOpenChange,
  authURL,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  authURL: string;
}) {
  const { t } = useI18n();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{t("Auth URL")}</DialogTitle>
          <DialogDescription className="sr-only">{authURL}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col items-center gap-4">
          <QRCode value={authURL} />
          <div className="flex w-full items-center gap-2 rounded-2xl bg-muted/60 px-3 py-2">
            <span dir="ltr" className="min-w-0 flex-1 truncate text-xs tabular-mono">
              {authURL}
            </span>
            <CopyButton value={authURL} />
          </div>
        </div>
        <DialogFooter>
          {isHttpUrl(authURL) && (
            <Button
              nativeButton={false}
              render={<a href={authURL} target="_blank" rel="noreferrer" />}
            >
              <ExternalLink className="size-4" />
              {t("Open auth URL")}
            </Button>
          )}
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {t("Close")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PeerSections({
  endpoint,
  canSendFiles,
  onShowPeer,
  onSendFiles,
  onConnectSSH,
}: {
  endpoint: TailscaleEndpointStatus;
  canSendFiles: (peer: TailscalePeer) => boolean;
  onShowPeer: (id: string) => void;
  onSendFiles: (peer: TailscalePeer, files: File[]) => void;
  onConnectSSH: (peer: TailscalePeer) => void;
}) {
  const now = useNow(30_000);
  const groups = endpoint.userGroups.flatMap((group) =>
    group.peers.length > 0 ? [{ group, peers: group.peers }] : [],
  );

  return (
    <>
      {groups.map(({ group, peers }) => (
        <ToolSection key={group.userID.toString()} title={group.displayName || group.loginName}>
          <ToolListSurface>
            {peers.map((peer) => (
              <PeerRow
                key={peer.stableID}
                peer={peer}
                now={now}
                onOpen={() => onShowPeer(peer.stableID)}
                onSendFiles={
                  canSendFiles(peer) ? (files) => onSendFiles(peer, files) : undefined
                }
                onConnectSSH={peerSSHAvailable(peer) ? () => onConnectSSH(peer) : undefined}
              />
            ))}
          </ToolListSurface>
        </ToolSection>
      ))}
    </>
  );
}

function useFileDrop(onFiles: ((files: File[]) => void) | undefined) {
  const [active, setActive] = useState(false);
  if (onFiles === undefined) {
    return { active: false, props: {} };
  }
  return {
    active,
    props: {
      onDragOver: (event: DragEvent<HTMLElement>) => {
        if (!event.dataTransfer.types.includes("Files")) {
          return;
        }
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
        setActive(true);
      },
      onDragLeave: (event: DragEvent<HTMLElement>) => {
        const target = event.relatedTarget;
        if (target instanceof Node && event.currentTarget.contains(target)) {
          return;
        }
        setActive(false);
      },
      onDrop: (event: DragEvent<HTMLElement>) => {
        event.preventDefault();
        setActive(false);
        onFiles(Array.from(event.dataTransfer.files));
      },
    },
  };
}

function PeerRow({
  peer,
  now,
  onOpen,
  onSendFiles,
  onConnectSSH,
}: {
  peer: TailscalePeer;
  now: number;
  onOpen: () => void;
  onSendFiles?: (files: File[]) => void;
  onConnectSSH?: () => void;
}) {
  const { t, language } = useI18n();
  const drop = useFileDrop(onSendFiles);
  const expiringSoon =
    peer.online &&
    !peer.expired &&
    peer.keyExpiry > 0n &&
    Number(peer.keyExpiry) * 1000 - now < 30 * 86400_000;
  const hasBadges =
    peer.online &&
    (peer.shareeNode ||
      peer.exitNode ||
      peer.expired ||
      expiringSoon ||
      peer.sshHostKeys.length > 0);

  return (
    <div
      className={cn(
        "flex items-center transition-colors",
        onConnectSSH && "pe-2",
        drop.active && "bg-primary/10 ring-2 ring-primary/50 ring-inset",
      )}
      {...drop.props}
    >
      <button
        type="button"
        onClick={onOpen}
        className="flex min-w-0 flex-1 items-center gap-3 px-4 py-3 text-start transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none active:bg-muted/70"
      >
        <StatusDot tone={peer.online ? "good" : "neutral"} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className="truncate text-sm font-semibold text-foreground">
              {peerDisplayName(peer)}
            </span>
            {peer.tailscaleIPs[0] && (
              <span dir="ltr" className="text-xs text-muted-foreground tabular-mono">
                {peer.tailscaleIPs[0]}
              </span>
            )}
          </div>
          {hasBadges && (
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              {peer.online && peer.shareeNode && <ToneBadge tone="bad">{t("Shared in")}</ToneBadge>}
              {peer.online && peer.exitNode && <ToneBadge tone="info">{t("Exit node")}</ToneBadge>}
              {peer.online && peer.expired && <ToneBadge tone="bad">{t("Expired")}</ToneBadge>}
              {expiringSoon && (
                <ToneBadge tone="neutral">
                  {t("Expires {time}", {
                    time: formatRelativeTime(Number(peer.keyExpiry) * 1000, now, language),
                  })}
                </ToneBadge>
              )}
              {peer.online && peer.sshHostKeys.length > 0 && <ToneBadge tone="good">SSH</ToneBadge>}
            </div>
          )}
        </div>
        <ChevronRight className="size-4 shrink-0 text-muted-foreground/70 rtl:rotate-180" />
      </button>
      {onConnectSSH && (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={t("Actions")}
                className="shrink-0 text-muted-foreground hover:text-foreground"
              />
            }
          >
            <MoreHorizontal className="size-4" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={onConnectSSH}>
              <Terminal className="size-4" />
              <span>{t("Connect via SSH")}</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}

function TaildropZone({
  onPick,
  onDrop,
}: {
  onPick: () => void;
  onDrop: (files: File[]) => void;
}) {
  const { t } = useI18n();
  const drop = useFileDrop(onDrop);
  return (
    <button
      type="button"
      onClick={onPick}
      {...drop.props}
      className={cn(
        "flex w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-border bg-card/60 px-4 py-4 text-center text-xs font-normal text-muted-foreground transition-colors hover:border-primary/50 hover:bg-muted/40 hover:text-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:outline-none",
        drop.active && "border-primary bg-primary/10 text-foreground",
      )}
    >
      <Upload className="size-4 shrink-0" />
      <span>{t("Drop files here to send, or click to select")}</span>
    </button>
  );
}

function PeerDetailBody({
  active,
  endpoint,
  peer,
  isSelf,
  onPickFiles,
  onDropFiles,
}: {
  active: boolean;
  endpoint: TailscaleEndpointStatus;
  peer: TailscalePeer;
  isSelf: boolean;
  onPickFiles?: () => void;
  onDropFiles?: (files: File[]) => void;
}) {
  const { t, language } = useI18n();
  const now = useNow(30_000);
  const ipv4 = peer.tailscaleIPs.find((address) => address !== "" && !address.includes(":"));
  const ipv6 = peer.tailscaleIPs.find((address) => address.includes(":"));
  const magicDns = peer.dnsName.replace(/\.$/, "");
  const pingTarget = peer.tailscaleIPs.find((address) => address !== "");

  const networkFields: DetailField[] =
    isSelf && endpoint.networkName !== ""
      ? [{ id: "network", label: t("Network"), value: endpoint.networkName, dir: "auto" }]
      : [];

  const addressFields: DetailField[] = (
    [
      { id: "magicDns", label: "MagicDNS", value: magicDns, copyable: true, dir: "ltr" },
      { id: "hostName", label: t("Hostname"), value: peer.hostName, copyable: true, dir: "auto" },
      { id: "ipv4", label: "IPv4", value: ipv4 ?? "", copyable: true, dir: "ltr" },
      { id: "ipv6", label: "IPv6", value: ipv6 ?? "", copyable: true, dir: "ltr" },
    ] satisfies DetailField[]
  ).filter((field) => field.value !== "");

  const detailFields: DetailField[] = (
    [
      { id: "os", label: t("OS"), value: peer.os, dir: "auto" },
      {
        id: "keyExpiry",
        label: t("Key expiry"),
        value: peer.expired
          ? t("Expired")
          : peer.keyExpiry > 0n
            ? formatRelativeTime(Number(peer.keyExpiry) * 1000, now, language)
            : t("Disabled"),
        dir: "auto",
      },
      {
        id: "lastSeen",
        label: t("Last seen"),
        value:
          !peer.online && peer.lastSeen > 0n
            ? formatRelativeTime(Number(peer.lastSeen) * 1000, now, language)
            : "",
        dir: "auto",
      },
      {
        id: "exitNode",
        label: t("Exit node"),
        value: peer.exitNodeOption ? (peer.exitNode ? t("Active") : t("Available")) : "",
        dir: "auto",
      },
      {
        id: "shareeNode",
        label: t("Shared in"),
        value: peer.shareeNode ? t("Yes") : "",
        dir: "auto",
      },
    ] satisfies DetailField[]
  ).filter((field) => field.value !== "");

  return (
    <div className="flex flex-col gap-5">
      <DetailFieldSection title={t("Network")} fields={networkFields} />

      <DetailFieldSection title={t("Addresses")} fields={addressFields} />

      {!isSelf && peer.online && pingTarget !== undefined ? (
        <PingSection active={active} endpoint={endpoint} peerIP={pingTarget} />
      ) : null}

      {onPickFiles && onDropFiles ? (
        <section className="flex flex-col gap-2">
          <h3 className="px-1 text-xs font-semibold tracking-wider text-muted-foreground uppercase">
            Taildrop
          </h3>
          <TaildropZone onPick={onPickFiles} onDrop={onDropFiles} />
        </section>
      ) : null}

      <DetailFieldSection title={t("Details")} fields={detailFields} />
    </div>
  );
}

function PingSection({
  active,
  endpoint,
  peerIP,
}: {
  active: boolean;
  endpoint: TailscaleEndpointStatus;
  peerIP: string;
}) {
  const api = useApi();
  const { t } = useI18n();
  const [history, setHistory] = useState<number[]>([]);
  const [latest, setLatest] = useState<TailscalePingResponse | null>(null);
  const { running, error, reportError, start: startAction, stop } = useStreamingAction();

  useEffect(() => {
    if (!active) {
      stop();
    }
  }, [active, stop]);

  const start = () => {
    if (!active || peerIP === "") {
      return;
    }
    startAction(async (signal) => {
      setHistory([]);
      setLatest(null);
      for await (const response of api.client.startTailscalePing(
        {
          endpointTag: endpoint.endpointTag,
          peerIP,
        },
        { signal },
      )) {
        if (response.error !== "") {
          reportError(response.error);
          continue;
        }
        reportError("");
        setLatest(response);
        setHistory((current) => {
          const next = current.concat(response.latencyMs);
          return next.length > 30 ? next.slice(next.length - 30) : next;
        });
      }
    });
  };

  return (
    <DetailSection
      title={t("Ping")}
      action={
        <Button
          type="button"
          variant="outline"
          size="icon-xs"
          title={running ? t("Stop") : t("Start")}
          aria-label={running ? t("Stop") : t("Start")}
          onClick={() => (running ? stop() : start())}
        >
          {running ? <Square className="size-3" /> : <Play className="size-3" />}
        </Button>
      }
    >
      {error !== "" && (
        <div className="px-3.5 py-2.5 text-xs break-words text-destructive">{error}</div>
      )}
      {latest && (
        <>
          <DetailRow
            label={
              latest.isDirect
                ? t("Direct connection")
                : latest.peerRelay !== ""
                  ? t("Peer relay connection")
                  : t("DERP-relayed connection")
            }
            value={`${latest.latencyMs.toFixed(1)} ms`}
            dir="ltr"
          />
          {!latest.isDirect && latest.peerRelay !== "" && (
            <DetailRow label={t("Peer relay")} value={latest.peerRelay} dir="ltr" />
          )}
          {!latest.isDirect && latest.peerRelay === "" && latest.derpRegionCode !== "" && (
            <DetailRow label={t("DERP region")} value={latest.derpRegionCode} dir="ltr" />
          )}
          {latest.isDirect && latest.endpoint !== "" && (
            <DetailRow label={t("Endpoint")} value={latest.endpoint} dir="ltr" />
          )}
          <div className="px-3.5 py-2.5">
            <Sparkline
              data={history}
              color={latest.isDirect ? "var(--status-good)" : "var(--status-info)"}
              height={56}
            />
          </div>
        </>
      )}
      {running && !latest && error === "" && (
        <div className="flex items-center gap-2 px-3.5 py-3 text-xs text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" />
          <span>{t("Connecting...")}</span>
        </div>
      )}
      {!latest && !running && error === "" && (
        <div className="px-3.5 py-3 text-xs text-muted-foreground">{t("No data")}</div>
      )}
    </DetailSection>
  );
}

function ExitNodeDialog({
  open,
  onOpenChange,
  endpoint,
  candidates,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  endpoint: TailscaleEndpointStatus;
  candidates: TailscalePeer[];
}) {
  const api = useApi();
  const { t } = useI18n();
  const { isMobile } = useViewport();
  const [search, setSearch] = useState("");
  const current = endpoint.exitNode?.stableID ?? "";

  const handleOpenChange = (next: boolean) => {
    if (!next) {
      setSearch("");
    }
    onOpenChange(next);
  };

  const select = (stableID: string) => {
    void api.setTailscaleExitNode(endpoint.endpointTag, stableID).catch(showError);
    handleOpenChange(false);
  };

  const query = search.trim().toLowerCase();
  const filtered = candidates.filter(
    (peer) =>
      query === "" ||
      peerDisplayName(peer).toLowerCase().includes(query) ||
      peer.hostName.toLowerCase().includes(query) ||
      peer.dnsName.toLowerCase().includes(query) ||
      peer.tailscaleIPs.some((address) => address.toLowerCase().includes(query)),
  );

  const listBody = (
    <>
      <SearchInput value={search} onChange={setSearch} autoFocus={!isMobile} className="shrink-0" />

      <div className="min-h-0 flex-1 divide-y divide-border/50 overflow-y-auto rounded-2xl border border-border/60">
        <button
          type="button"
          onClick={() => select("")}
          className={cn(
            "flex w-full items-center gap-3 px-3.5 py-2.5 text-start text-sm transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none",
            current === "" && "bg-muted/40 font-semibold",
          )}
        >
          <span className="min-w-0 flex-1 truncate text-foreground">{t("Disabled")}</span>
          {current === "" && <Check className="size-4 shrink-0 text-primary" />}
        </button>

        {filtered.map((peer) => {
          const selected = current === peer.stableID;
          return (
            <button
              key={peer.stableID}
              type="button"
              onClick={() => select(peer.stableID)}
              className={cn(
                "flex w-full items-center gap-3 px-3.5 py-2.5 text-start text-sm transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none",
                selected && "bg-muted/40 font-semibold",
              )}
            >
              <StatusDot tone={peer.online ? "good" : "neutral"} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-foreground">{peerDisplayName(peer)}</div>
                {peer.tailscaleIPs[0] && (
                  <div dir="ltr" className="text-xs text-muted-foreground tabular-mono">
                    {peer.tailscaleIPs[0]}
                  </div>
                )}
              </div>
              {selected && <Check className="size-4 shrink-0 text-primary" />}
            </button>
          );
        })}

        {filtered.length === 0 && query !== "" && (
          <div className="px-3.5 py-6 text-center text-sm text-muted-foreground">
            {t("No matching peers")}
          </div>
        )}
      </div>
    </>
  );

  if (isMobile) {
    return (
      <Drawer open={open} onOpenChange={handleOpenChange}>
        <DrawerContent>
          <DrawerHeader className="border-b border-border/60">
            <DrawerTitle>{t("Exit node")}</DrawerTitle>
            <DrawerDescription className="sr-only">{t("Exit node")}</DrawerDescription>
          </DrawerHeader>
          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden px-5 py-4">
            {listBody}
          </div>
          <DrawerFooter>
            <DrawerClose render={<Button type="button" variant="outline" />}>
              {t("Close")}
            </DrawerClose>
          </DrawerFooter>
        </DrawerContent>
      </Drawer>
    );
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="flex max-h-[min(80dvh,100%)] flex-col gap-4 overflow-hidden">
        <DialogHeader className="shrink-0">
          <DialogTitle>{t("Exit node")}</DialogTitle>
          <DialogDescription className="sr-only">{t("Exit node")}</DialogDescription>
        </DialogHeader>
        {listBody}
        <DialogFooter className="shrink-0">
          <DialogClose render={<Button type="button" variant="outline" />}>
            {t("Close")}
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
