import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Download,
  File,
  Loader2,
  MoreHorizontal,
  Share2,
  Trash2,
  X,
} from "lucide-react";

import type { DaemonApi } from "@/api/daemon";
import { formatBytes, formatRelativeTime } from "@/api/format";
import { isTerminalCode, StreamStore, useStream } from "@/api/stream";
import { navigate, useApi, useNow } from "@/app/context";
import { showError } from "@/app/errorStore";
import { useStreamOutage } from "@/app/hooks";
import { useI18n } from "@/app/i18n";
import { PageHeader } from "@/components/layout/PageHeader";
import { EmptyState } from "@/components/shared/EmptyState";
import { StreamErrorBanner } from "@/components/shared/StreamBanner";
import { Alert, AlertDescription } from "@/components/ui/alert";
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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type {
  TaildropFile,
  TaildropReceivingFile,
  TailscalePeer,
} from "@/gen/daemon/started_service_pb";
import { canShare, canShareFiles, shareError, shareFile } from "@/lib/sharing";
import {
  dismissTaildropSend,
  startTaildropSend,
  useTaildropSendFailures,
  useTaildropSendSessions,
  type TaildropSendSessionState,
} from "@/lib/taildropSend";
import { peerDisplayName } from "@/lib/tailscale";
import { ToolListSurface, ToolSection } from "./ToolsView";

function combineAbortSignals(...signals: (AbortSignal | undefined)[]): {
  signal: AbortSignal;
  dispose: () => void;
} {
  const active = signals.filter((signal): signal is AbortSignal => signal !== undefined);
  if (typeof AbortSignal !== "undefined" && typeof AbortSignal.any === "function") {
    return { signal: AbortSignal.any(active), dispose: () => {} };
  }
  const fallback = new AbortController();
  const cleanups: (() => void)[] = [];
  const dispose = () => {
    for (const cleanup of cleanups) {
      cleanup();
    }
    cleanups.length = 0;
  };
  for (const signal of active) {
    if (signal.aborted) {
      dispose();
      fallback.abort(signal.reason);
      return { signal: fallback.signal, dispose: () => {} };
    }
    const onAbort = () => {
      dispose();
      fallback.abort(signal.reason);
    };
    signal.addEventListener("abort", onAbort, { once: true });
    cleanups.push(() => signal.removeEventListener("abort", onAbort));
  }
  return { signal: fallback.signal, dispose };
}

function isStandalonePwa(): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  return (
    window.matchMedia?.("(display-mode: standalone)").matches === true ||
    (navigator as { standalone?: boolean }).standalone === true
  );
}

const MEDIA_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  bmp: "image/bmp",
  pdf: "application/pdf",
  txt: "text/plain",
  log: "text/plain",
  json: "application/json",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  mp4: "video/mp4",
  webm: "video/webm",
};

function mediaType(name: string): string {
  const dot = name.lastIndexOf(".");
  const known = dot >= 0 ? MEDIA_TYPES[name.slice(dot + 1).toLowerCase()] : undefined;
  return known ?? "application/octet-stream";
}

export function taildropPath(tag: string): string {
  return `tools/tailscale/${encodeURIComponent(tag)}/taildrop`;
}

export function TaildropNavBadge() {
  const api = useApi();
  const tailscale = useStream(api.tailscale);
  const failed = useTaildropSendFailures(api);
  const count = tailscale.data.endpoints.reduce(
    (total, endpoint) => total + endpoint.unreadFileCount,
    0,
  );
  if (failed.length > 0) {
    return (
      <Badge variant="destructive" className="h-5 min-w-5 px-1.5 text-[11px] tabular-mono">
        !
      </Badge>
    );
  }
  if (count === 0) {
    return null;
  }
  return (
    <Badge variant="default" className="h-5 min-w-5 px-1.5 text-[11px] tabular-mono">
      {count}
    </Badge>
  );
}

export function TaildropNavDot() {
  const api = useApi();
  const tailscale = useStream(api.tailscale);
  const failed = useTaildropSendFailures(api);
  const hasFailed = failed.length > 0;
  const unread = tailscale.data.endpoints.reduce(
    (total, endpoint) => total + endpoint.unreadFileCount,
    0,
  );
  if (hasFailed) {
    return <span aria-hidden="true" className="block size-2 rounded-full bg-destructive" />;
  }
  if (unread > 0) {
    return <span aria-hidden="true" className="block size-2 rounded-full bg-primary" />;
  }
  return null;
}

interface TaildropInboxData {
  files: TaildropFile[];
  receiving: TaildropReceivingFile[];
  loaded: boolean;
}

const OBJECT_URL_LIFETIME = 60_000;
const BLOB_FLUSH_THRESHOLD = 8 * 1024 * 1024;

export function TaildropView(props: { tag: string }) {
  const api = useApi();
  const { t } = useI18n();
  const now = useNow(30_000);
  const store = useMemo(
    () =>
      new StreamStore<TaildropInboxData>(
        () => ({ files: [], receiving: [], loaded: false }),
        async ({ signal, update }) => {
          for await (const message of api.client.subscribeTaildropInbox(
            { endpointTag: props.tag },
            { signal },
          )) {
            update(() => ({
              files: message.files,
              receiving: message.receiving,
              loaded: true,
            }));
          }
        },
      ),
    [api, props.tag],
  );
  const inbox = useStream(store);
  const sending = useTaildropSendSessions(api, props.tag);
  const endpointPath = `tools/tailscale/${encodeURIComponent(props.tag)}`;
  const markedScopeRef = useRef<{ api: DaemonApi; tag: string } | null>(null);
  const empty =
    sending.length === 0 && inbox.data.files.length === 0 && inbox.data.receiving.length === 0;

  // Scope per-(api, tag) download cancellations to an AbortController cleaned up on server/endpoint switch.
  const [scopeAbort, setScopeAbort] = useState(() => new AbortController());
  useEffect(() => {
    const controller = new AbortController();
    setScopeAbort(controller);
    return () => controller.abort();
  }, [api, props.tag]);

  useEffect(() => {
    if (
      !inbox.data.loaded ||
      empty ||
      (markedScopeRef.current?.api === api && markedScopeRef.current.tag === props.tag)
    ) {
      return;
    }
    markedScopeRef.current = { api, tag: props.tag };
    void api.client.markTaildropInboxRead({ endpointTag: props.tag }).catch(showError);
  }, [api, props.tag, inbox.data.loaded, empty]);

  useEffect(() => {
    if (!inbox.data.loaded || !empty) {
      return;
    }
    navigate(endpointPath);
  }, [inbox.data.loaded, empty, endpointPath]);

  const outage = useStreamOutage(inbox, isTerminalCode(inbox.errorCode));
  const terminalError =
    inbox.phase === "error" && isTerminalCode(inbox.errorCode) ? (inbox.error ?? "") : null;
  useEffect(() => {
    if (terminalError === null) {
      return;
    }
    showError(terminalError);
    navigate(endpointPath);
  }, [terminalError, endpointPath]);

  const [confirmDeleteAll, setConfirmDeleteAll] = useState(false);

  const deleteAll = () => {
    for (const file of inbox.data.files) {
      void api.client
        .deleteTaildropFile({ endpointTag: props.tag, name: file.name })
        .catch(showError);
    }
    setConfirmDeleteAll(false);
  };

  return (
    <div className="flex w-full flex-col gap-6">
      <PageHeader
        title="Taildrop"
        back={{ label: "Tailscale", onClick: () => navigate(endpointPath) }}
        actions={
          inbox.data.files.length > 0 ? (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button type="button" variant="outline" size="icon" aria-label={t("Others")} />
                }
              >
                <MoreHorizontal className="size-4" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem
                  variant="destructive"
                  onClick={() => setConfirmDeleteAll(true)}
                >
                  <Trash2 className="size-4" />
                  {t("Delete All")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : undefined
        }
      />

      <StreamErrorBanner error={outage} />

      {!inbox.data.loaded && sending.length === 0 && outage === null && (
        <EmptyState icon={<Loader2 className="size-5 animate-spin" />}>
          {t("Loading...")}
        </EmptyState>
      )}

      <div className="flex flex-col gap-6">
        {sending.length > 0 && (
          <ToolSection title={t("Send")}>
            <div className="flex flex-col gap-3">
              {sending.map((session) => (
                <SendSessionSurface key={session.id} session={session} />
              ))}
            </div>
          </ToolSection>
        )}

        {inbox.data.receiving.length > 0 && (
          <ToolSection title={t("Receive")}>
            <ToolListSurface>
              {inbox.data.receiving.map((file) => (
                <TransferRow
                  key={`${file.senderID}:${file.name}`}
                  name={file.name}
                  peer={file.senderName !== "" ? t("From {name}", { name: file.senderName }) : ""}
                  transferred={Number(file.receivedBytes)}
                  size={Number(file.size)}
                  onCancel={() => {
                    void api.client
                      .cancelTaildropReceiving({
                        endpointTag: props.tag,
                        senderID: file.senderID,
                        name: file.name,
                      })
                      .catch(showError);
                  }}
                />
              ))}
            </ToolListSurface>
          </ToolSection>
        )}

        {inbox.data.files.length > 0 && (
          <ToolSection title={t("Files")}>
            <ToolListSurface>
              {inbox.data.files.map((file) => (
                <InboxRow
                  key={`${props.tag}:${file.name}`}
                  endpointTag={props.tag}
                  file={file}
                  now={now}
                  scopeSignal={scopeAbort.signal}
                />
              ))}
            </ToolListSurface>
          </ToolSection>
        )}
      </div>

      <AlertDialog open={confirmDeleteAll} onOpenChange={setConfirmDeleteAll}>
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>{t("Delete All")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("{count} files", { count: inbox.data.files.length })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogAction variant="destructive" onClick={deleteAll}>
              {t("Delete")}
            </AlertDialogAction>
            <AlertDialogCancel>{t("Cancel")}</AlertDialogCancel>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function SendSessionSurface({ session }: { session: TaildropSendSessionState }) {
  const { t } = useI18n();
  const isBatch = session.files.length > 1;
  const hasError = session.error !== "";
  const sessionDone = session.finished || hasError;
  const peerLabel = t("To {name}", { name: session.peerName });

  return (
    <ToolListSurface>
      {isBatch && (
        <div className="flex items-center justify-between gap-3 px-4 py-2.5">
          <div className="min-w-0 flex-1">
            <div className="truncate text-xs font-semibold text-foreground">{peerLabel}</div>
            <div className="text-xs text-muted-foreground">
              {t("{count} files", { count: session.files.length })}
            </div>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className={
              !sessionDone
                ? "text-destructive hover:bg-destructive/10 hover:text-destructive"
                : undefined
            }
            onClick={() => dismissTaildropSend(session.id)}
          >
            {sessionDone ? t("Dismiss") : t("Cancel all")}
          </Button>
        </div>
      )}
      {session.files.map((file, index) => {
        const rowFinished = file.completed || session.finished;
        return (
          <TransferRow
            key={`${session.id}:${index}`}
            name={file.name}
            peer={isBatch ? "" : peerLabel}
            transferred={file.completed ? file.size : file.sentBytes}
            size={file.size}
            finished={rowFinished}
            onCancel={
              isBatch || hasError || (file.completed && !session.finished)
                ? undefined
                : () => dismissTaildropSend(session.id)
            }
          />
        );
      })}
      {hasError && (
        <div className="p-3">
          <Alert variant="destructive">
            <AlertTriangle className="size-4" />
            <AlertDescription className="flex flex-col gap-2 text-destructive">
              <div className="min-w-0 break-words">
                <span className="font-semibold">{peerLabel}</span>
                {": "}
                {session.error}
              </div>
              {!isBatch && (
                <div>
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    className="text-foreground"
                    onClick={() => dismissTaildropSend(session.id)}
                  >
                    {t("Dismiss")}
                  </Button>
                </div>
              )}
            </AlertDescription>
          </Alert>
        </div>
      )}
    </ToolListSurface>
  );
}

function ProgressBar({ value }: { value: number }) {
  const percent = Math.round(Math.min(1, Math.max(0, value)) * 100);
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
      <div
        className="h-full rounded-full bg-primary transition-[width] duration-150"
        style={{ width: `${percent}%` }}
      />
    </div>
  );
}

function TransferRow({
  name,
  peer,
  transferred,
  size,
  finished = false,
  onCancel,
}: {
  name: string;
  peer: string;
  transferred: number;
  size: number;
  finished?: boolean;
  onCancel?: () => void;
}) {
  const { t } = useI18n();
  const sizeText =
    size < 0
      ? formatBytes(transferred)
      : finished && transferred >= size
        ? formatBytes(size)
        : `${formatBytes(transferred)} / ${formatBytes(size)}`;

  return (
    <div className="flex flex-col gap-2.5 px-4 py-3">
      <div className="flex items-center gap-3">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground">
          <File className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold text-foreground">{name}</div>
          <div className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
            <span dir="ltr" className="tabular-mono">
              {sizeText}
            </span>
            {peer !== "" && (
              <>
                <span aria-hidden="true">·</span>
                <span className="truncate">{peer}</span>
              </>
            )}
          </div>
        </div>
        {onCancel && (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            className={
              !finished ? "text-destructive hover:bg-destructive/10 hover:text-destructive" : undefined
            }
            title={finished ? t("Dismiss") : t("Cancel")}
            aria-label={finished ? t("Dismiss") : t("Cancel")}
            onClick={onCancel}
          >
            <X className="size-4" />
          </Button>
        )}
      </div>
      {!finished && size > 0 && <ProgressBar value={transferred / size} />}
    </div>
  );
}

function onShareError(error: unknown): void {
  const reportableError = shareError(error);
  if (reportableError !== null) {
    showError(reportableError);
  }
}

async function receiveTaildropFile(
  api: DaemonApi,
  endpointTag: string,
  name: string,
  type: string,
  signal: AbortSignal,
  onProgress: (transferred: number, size: number) => void,
): Promise<Blob> {
  let content = new Blob([], { type });
  let pending: BlobPart[] = [];
  let pendingBytes = 0;
  let transferred = 0;
  let size = -1;
  const flush = () => {
    if (pendingBytes === 0) {
      return;
    }
    content = new Blob([content, ...pending], { type });
    pending = [];
    pendingBytes = 0;
  };
  for await (const chunk of api.client.downloadTaildropFile({ endpointTag, name }, { signal })) {
    if (size < 0) {
      size = Number(chunk.size);
    }
    if (chunk.data.length === 0) {
      continue;
    }
    pending.push(new Uint8Array(chunk.data).buffer);
    pendingBytes += chunk.data.length;
    transferred += chunk.data.length;
    onProgress(transferred, size);
    if (pendingBytes >= BLOB_FLUSH_THRESHOLD) {
      flush();
    }
  }
  flush();
  if (transferred !== size) {
    throw new Error(`incomplete download: ${transferred} of ${size} bytes`);
  }
  return content;
}

function saveInBrowser(name: string, content: Blob) {
  const url = URL.createObjectURL(content);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), OBJECT_URL_LIFETIME);
}

function openInBrowser(name: string, content: Blob, popup: Window | null) {
  // Standalone iOS PWAs cannot read PWA-scoped blob: URLs from _blank WebViews and async popups are blocked.
  if (isStandalonePwa() || popup === null || popup.closed) {
    saveInBrowser(name, content);
    return;
  }
  const url = URL.createObjectURL(content);
  try {
    popup.location.href = url;
  } catch {
    URL.revokeObjectURL(url);
    saveInBrowser(name, content);
    return;
  }
  setTimeout(() => URL.revokeObjectURL(url), OBJECT_URL_LIFETIME);
}

type DownloadAction = "open" | "save" | "share";

function InboxRow({
  endpointTag,
  file,
  now,
  scopeSignal,
}: {
  endpointTag: string;
  file: TaildropFile;
  now: number;
  scopeSignal: AbortSignal;
}) {
  const api = useApi();
  const { t, language } = useI18n();
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ transferred: number; size: number } | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const name = file.name;
  const abortRef = useRef<AbortController | null>(null);
  const shareSupported = canShare() && canShareFiles();

  useEffect(() => () => abortRef.current?.abort(), []);

  const download = (action: DownloadAction) => {
    if (busy || scopeSignal.aborted) {
      return;
    }
    setBusy(true);
    setProgress(null);
    const controller = new AbortController();
    abortRef.current = controller;
    const { signal, dispose } = combineAbortSignals(scopeSignal, controller.signal);
    const type = action === "save" ? "application/octet-stream" : mediaType(name);
    const popup =
      action === "open" && type !== "application/octet-stream" && !isStandalonePwa()
        ? window.open("", "_blank")
        : null;
    if (popup) {
      popup.opener = null;
    }
    const closePopup = () => {
      if (popup && !popup.closed) {
        popup.close();
      }
    };
    void receiveTaildropFile(
      api,
      endpointTag,
      name,
      type,
      signal,
      (transferred, size) => {
        if (!signal.aborted) {
          setProgress({ transferred, size });
        }
      },
    )
      .then(async (content) => {
        if (signal.aborted) {
          closePopup();
          return;
        }
        if (action === "save") {
          saveInBrowser(name, content);
          return;
        }
        if (action === "open") {
          openInBrowser(name, content, popup);
          return;
        }
        await shareFile(name, content, type).catch(onShareError);
      })
      .catch((error: unknown) => {
        closePopup();
        if (!signal.aborted) {
          showError(error);
        }
      })
      .finally(() => {
        dispose();
        if (abortRef.current === controller) {
          abortRef.current = null;
          setBusy(false);
          setProgress(null);
        }
      });
  };

  return (
    <div className="flex items-center gap-2 pe-2">
      <button
        type="button"
        onClick={() => download("open")}
        className="flex min-w-0 flex-1 items-center gap-3 px-4 py-3 text-start transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none"
      >
        <span className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground">
          {busy ? <Loader2 className="size-4 animate-spin" /> : <File className="size-4" />}
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold text-foreground">{name}</div>
          <div className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
            <span dir="ltr" className="tabular-mono">
              {formatBytes(file.size)}
            </span>
            {file.senderName !== "" && (
              <>
                <span aria-hidden="true">·</span>
                <span className="truncate">{t("From {name}", { name: file.senderName })}</span>
              </>
            )}
            {file.modifiedAt > 0n && (
              <>
                <span aria-hidden="true">·</span>
                <span className="truncate">
                  {formatRelativeTime(Number(file.modifiedAt) * 1000, now, language)}
                </span>
              </>
            )}
          </div>
          {progress !== null && progress.size > 0 && (
            <div className="mt-2">
              <ProgressBar value={progress.transferred / progress.size} />
            </div>
          )}
        </div>
      </button>

      <DropdownMenu>
        <DropdownMenuTrigger
          render={<Button type="button" variant="ghost" size="icon-xs" aria-label={t("Actions")} />}
        >
          <MoreHorizontal className="size-4" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onClick={() => download("save")} disabled={busy}>
            <Download className="size-4" />
            {t("Save")}
          </DropdownMenuItem>
          {shareSupported && (
            <DropdownMenuItem onClick={() => download("share")} disabled={busy}>
              <Share2 className="size-4" />
              {t("Share")}
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onClick={() => setConfirmingDelete(true)}>
            <Trash2 className="size-4" />
            {t("Delete")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <AlertDialog open={confirmingDelete} onOpenChange={setConfirmingDelete}>
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>{t("Delete")}</AlertDialogTitle>
            <AlertDialogDescription className="min-w-0 max-w-full break-words">
              {t("Delete this received file?")}{" "}
              <span className="break-all">({name})</span>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                void api.client
                  .deleteTaildropFile({ endpointTag, name })
                  .catch(showError);
              }}
            >
              {t("Delete")}
            </AlertDialogAction>
            <AlertDialogCancel>{t("Cancel")}</AlertDialogCancel>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

export function useTaildropSend(tag: string) {
  const api = useApi();
  const inputRef = useRef<HTMLInputElement>(null);
  const targetRef = useRef<{ peer: TailscalePeer; api: DaemonApi; tag: string } | null>(null);

  const send = (peer: TailscalePeer, files: File[]) => {
    if (files.length === 0) {
      return;
    }
    startTaildropSend(api, tag, peer.stableID, peerDisplayName(peer), files);
    navigate(taildropPath(tag));
  };

  const pick = (peer: TailscalePeer) => {
    const input = inputRef.current;
    if (!input) {
      return;
    }
    targetRef.current = { peer, api, tag };
    input.value = "";
    input.click();
  };

  const element = (
    <input
      ref={inputRef}
      className="sr-only"
      type="file"
      multiple
      onChange={(event) => {
        const target = targetRef.current;
        targetRef.current = null;
        if (target && target.api === api && target.tag === tag) {
          send(target.peer, Array.from(event.target.files ?? []));
        }
      }}
    />
  );

  return { send, pick, element };
}
