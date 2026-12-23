import { FitAddon } from "@xterm/addon-fit";
import { Terminal, type ITheme } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { Check, Copy, Loader2, MoreHorizontal, Plus, Terminal as TerminalIcon, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

import { useStream } from "@/api/stream";
import { navigate, useApi, useIsMobile, useNavigationGuard } from "@/app/context";
import { showError } from "@/app/errorStore";
import { useKeyboardInset, useTerminalConfig } from "@/app/hooks";
import { useI18n } from "@/app/i18n";
import { useLatestRef } from "@/app/useLatest";
import { PageHeader } from "@/components/layout/PageHeader";
import { EmptyState } from "@/components/shared/EmptyState";
import { TerminalSessionLayout } from "@/components/shared/TerminalSessionLayout";
import { SYMBOL_BAR_HEIGHT } from "@/components/shared/TerminalSymbolBar";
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
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { StartedService, type TailscalePeer } from "@/gen/daemon/started_service_pb";
import { useViewport } from "@/hooks/useViewport";
import { allPeers, peerDisplayName } from "@/lib/tailscale";
import {
  buildSSHSession,
  loadSSHPrefs,
  peerSSHAddress,
  peerSSHAvailable,
  SSH_DEFAULT_TERMINAL_TYPE,
  SSH_DEFAULT_USERNAME,
  sshSessionPath,
  type SSHSessionOptions,
} from "@/lib/tailscaleSSH";
import {
  armModifier,
  consumeArmed,
  encodeSpecial,
  encodeText,
  hasActiveModifier,
  type ModKey,
  type Modifiers,
  type TerminalKey,
} from "@/lib/terminalKeys";
import {
  currentScheme,
  resolveTheme,
  resolveThemeSync,
  terminalFontFamily,
  terminalFontSize,
  type Scheme,
} from "@/lib/terminalTheme";
import { cn } from "@/lib/utils";

export function TailscaleSSHView(props: {
  tag: string;
  peerID: string;
  username: string;
  terminalType: string;
}) {
  const api = useApi();
  const { t } = useI18n();
  const tailscale = useStream(api.tailscale);

  const endpoint = tailscale.data.endpoints.find((entry) => entry.endpointTag === props.tag);
  const peer = allPeers(endpoint).find((entry) => entry.stableID === props.peerID);

  if (!peer) {
    return (
      <div className="flex h-full min-h-0 w-full flex-1 flex-col gap-3">
        <PageHeader
          title="SSH"
          back={{
            label: "Tailscale",
            onClick: () => navigate(`tools/tailscale/${encodeURIComponent(props.tag)}`),
          }}
        />
        {tailscale.data.loaded ? (
          <div className="flex min-h-0 flex-1 items-center justify-center rounded-2xl border border-border bg-card">
            <EmptyState icon={TerminalIcon} title={t("Peer not found")} />
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 items-center justify-center rounded-2xl border border-border bg-card">
            <EmptyState icon={<Loader2 className="size-5 animate-spin" />}>
              {t("Loading...")}
            </EmptyState>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 w-full flex-1 flex-col gap-3">
      <TailscaleSSHSession
        tag={props.tag}
        peer={peer}
        username={props.username}
        terminalType={props.terminalType}
      />
    </div>
  );
}

function TailscaleSSHSession(props: {
  tag: string;
  peer: TailscalePeer;
  username: string;
  terminalType: string;
}) {
  const [initialSession] = useState(() =>
    buildSSHSession(props.tag, props.peer, props.username, props.terminalType),
  );
  return (
    <TerminalContainer
      tag={props.tag}
      initialSession={initialSession}
      setWindowTitle
      peerID={props.peer.stableID}
    />
  );
}

export function TerminalOverlay(props: {
  tag: string;
  initialSession: SSHSessionOptions;
  onClose: () => void;
}) {
  const isMobile = useIsMobile();
  const keyboardInset = useKeyboardInset();
  const keyboardVisible = isMobile && keyboardInset > 100;

  return (
    <div
      className={cn(
        "fixed inset-0 z-50 flex flex-col gap-3 bg-background pt-[calc(0.75rem+env(safe-area-inset-top,0px))] pr-[calc(1rem+env(safe-area-inset-right,0px))] pl-[calc(1rem+env(safe-area-inset-left,0px))]",
        keyboardVisible ? "pb-0" : "pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))]",
      )}
    >
      <TerminalContainer
        tag={props.tag}
        initialSession={props.initialSession}
        onClose={props.onClose}
      />
    </div>
  );
}

function TerminalOverlayHeader(props: {
  title: string;
  subtitle?: string;
  actions: ReactNode;
}) {
  const { isLandscapePhone } = useViewport();
  return (
    <header
      className={cn(
        "flex min-h-9 shrink-0 items-center justify-between gap-2 pb-1",
        isLandscapePhone && "pb-0",
      )}
    >
      <div className="min-w-0 flex-1">
        <h1 className="truncate text-2xl leading-8 font-semibold tracking-[-0.02em] text-foreground">
          {props.title}
        </h1>
        {props.subtitle ? (
          <p className="truncate text-xs leading-4 text-muted-foreground">{props.subtitle}</p>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center gap-2">{props.actions}</div>
    </header>
  );
}

interface ManagedSession {
  id: number;
  options: SSHSessionOptions;
  title: string;
  statusLine: string | null;
  ended: boolean;
}

function sessionDisplayTitle(session: ManagedSession): string {
  const remote = session.title.trim();
  return remote !== "" ? remote : `${session.options.username}@${session.options.peerName}`;
}

function TerminalContainer(props: {
  tag: string;
  initialSession: SSHSessionOptions;
  onClose?: () => void;
  setWindowTitle?: boolean;
  peerID?: string;
}) {
  const api = useApi();
  const { t } = useI18n();
  const tailscale = useStream(api.tailscale);
  const idRef = useRef(1);
  const exitTimersRef = useRef<Set<number>>(new Set());
  const [pendingLeave, setPendingLeave] = useState<{
    proceed: () => void;
    title?: string;
    description?: string;
  } | null>(null);
  const [state, setState] = useState<{ sessions: ManagedSession[]; activeID: number }>(() => ({
    sessions: [{ id: 1, options: props.initialSession, title: "", statusLine: null, ended: false }],
    activeID: 1,
  }));

  const active = state.sessions.find((session) => session.id === state.activeID);
  const activeTitle = active ? sessionDisplayTitle(active) : "SSH";
  const standalone = props.setWindowTitle === true;
  const isOverlay = props.onClose !== undefined;
  const hasLiveSession = state.sessions.some((session) => !session.ended);

  useNavigationGuard(hasLiveSession, (proceed) => setPendingLeave({ proceed }));

  useEffect(() => {
    const timers = exitTimersRef.current;
    return () => {
      for (const timer of timers) {
        window.clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  useEffect(() => {
    if (!props.setWindowTitle) {
      return;
    }
    const previousTitle = document.title;
    return () => {
      document.title = previousTitle;
    };
  }, [props.setWindowTitle]);

  useEffect(() => {
    if (props.setWindowTitle) {
      document.title = activeTitle;
    }
  }, [props.setWindowTitle, activeTitle]);

  const onCloseRef = useLatestRef(props.onClose);
  useEffect(() => {
    if (state.sessions.length > 0) {
      return;
    }
    if (onCloseRef.current) {
      onCloseRef.current();
    } else if (props.setWindowTitle) {
      window.close();
    }
  }, [props.setWindowTitle, state.sessions.length, onCloseRef]);

  const addSession = (options: SSHSessionOptions) => {
    const id = ++idRef.current;
    setState((current) => ({
      sessions: [...current.sessions, { id, options, title: "", statusLine: null, ended: false }],
      activeID: id,
    }));
  };

  const updateSession = (id: number, patch: Partial<ManagedSession>) => {
    setState((current) => ({
      ...current,
      sessions: current.sessions.map((session) =>
        session.id === id ? { ...session, ...patch } : session,
      ),
    }));
  };

  const removeSession = (id: number) => {
    setState((current) => {
      const sessions = current.sessions.filter((entry) => entry.id !== id);
      const activeID =
        current.activeID === id ? (sessions[sessions.length - 1]?.id ?? 0) : current.activeID;
      return { sessions, activeID };
    });
  };

  const requestCloseSession = (session: ManagedSession) => {
    if (!session.ended) {
      setPendingLeave({
        title: t("Close session"),
        description: sessionDisplayTitle(session),
        proceed: () => removeSession(session.id),
      });
    } else {
      removeSession(session.id);
    }
  };

  const prefs = loadSSHPrefs();
  const endpoint = tailscale.data.endpoints.find((entry) => entry.endpointTag === props.tag);
  const rememberedPeers = allPeers(endpoint).filter(
    (peer) =>
      prefs[peer.stableID]?.remember &&
      peerSSHAvailable(peer) &&
      peerSSHAddress(peer) !== active?.options.peerAddress,
  );

  const duplicateSession = () => {
    if (active) {
      addSession({ ...active.options });
    }
  };

  const openRememberedPeer = (stableID: string) => {
    const peer = allPeers(endpoint).find((entry) => entry.stableID === stableID);
    if (!peer) {
      return;
    }
    const peerPrefs = prefs[peer.stableID];
    addSession(
      buildSSHSession(
        props.tag,
        peer,
        peerPrefs?.username ?? SSH_DEFAULT_USERNAME,
        peerPrefs?.terminalType ?? SSH_DEFAULT_TERMINAL_TYPE,
      ),
    );
  };

  const currentPeerID = props.peerID;

  const openSessionWindow = (stableID: string, username: string, terminalType: string) => {
    const path = sshSessionPath(props.tag, stableID, username, terminalType);
    const url = new URL(location.href);
    url.hash = `#/${path}`;
    const popup = window.open(url.toString(), "_blank", "width=960,height=640");
    if (popup === null) {
      showError(t("Popup was blocked by the browser. Allow popups for this site and try again."));
    }
  };

  const handleClose = () => {
    const close = props.onClose;
    if (!close) {
      return;
    }
    if (hasLiveSession) {
      setPendingLeave({ proceed: close });
    } else {
      close();
    }
  };

  const headerActions = (
    <div className="flex items-center gap-2">
      {state.sessions.length > 0 &&
        (standalone ? (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  aria-label={t("New Session")}
                  title={t("New Session")}
                />
              }
            >
              <Plus className="size-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {currentPeerID !== undefined && (
                <DropdownMenuItem
                  onClick={() =>
                    openSessionWindow(
                      currentPeerID,
                      props.initialSession.username,
                      props.initialSession.terminalType,
                    )
                  }
                >
                  <Copy className="size-4" />
                  <bdi className="block min-w-0 flex-1 truncate">
                    {props.initialSession.peerName}
                  </bdi>
                </DropdownMenuItem>
              )}
              {rememberedPeers.map((peer) => (
                <DropdownMenuItem
                  key={peer.stableID}
                  onClick={() =>
                    openSessionWindow(
                      peer.stableID,
                      prefs[peer.stableID]?.username ?? SSH_DEFAULT_USERNAME,
                      prefs[peer.stableID]?.terminalType ?? SSH_DEFAULT_TERMINAL_TYPE,
                    )
                  }
                >
                  <Plus className="size-4" />
                  <bdi className="block min-w-0 flex-1 truncate">
                    {peerDisplayName(peer)}
                  </bdi>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  aria-label={t("More")}
                  title={t("More")}
                />
              }
            >
              <MoreHorizontal className="size-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {rememberedPeers.length === 0 ? (
                <DropdownMenuItem onClick={duplicateSession}>
                  <Plus className="size-4" />
                  <span>{t("New Session")}</span>
                </DropdownMenuItem>
              ) : (
                <DropdownMenuGroup>
                  <DropdownMenuLabel>{t("New Session")}</DropdownMenuLabel>
                  {active && (
                    <DropdownMenuItem onClick={duplicateSession}>
                      <Copy className="size-4" />
                      <bdi className="block min-w-0 flex-1 truncate">
                        {active.options.peerName}
                      </bdi>
                    </DropdownMenuItem>
                  )}
                  {rememberedPeers.map((peer) => (
                    <DropdownMenuItem
                      key={peer.stableID}
                      onClick={() => openRememberedPeer(peer.stableID)}
                    >
                      <Plus className="size-4" />
                      <bdi className="block min-w-0 flex-1 truncate">
                        {peerDisplayName(peer)}
                      </bdi>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuGroup>
              )}
              <DropdownMenuSeparator />
              {state.sessions.map((session) => (
                <DropdownMenuItem
                  key={session.id}
                  onClick={() => setState((current) => ({ ...current, activeID: session.id }))}
                >
                  <span className="flex size-4 shrink-0 items-center justify-center">
                    {session.id === state.activeID && <Check className="size-3.5 text-primary" />}
                  </span>
                  <bdi className="block min-w-0 flex-1 truncate">
                    {sessionDisplayTitle(session)}
                  </bdi>
                </DropdownMenuItem>
              ))}
              {state.sessions.length > 1 && active && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    variant="destructive"
                    onClick={() => requestCloseSession(active)}
                  >
                    <X className="size-4" />
                    <span>{t("Close session")}</span>
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        ))}
      {props.onClose && (
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label={t("Close")}
          title={t("Close")}
          onClick={handleClose}
        >
          <X className="size-4" />
        </Button>
      )}
    </div>
  );

  return (
    <>
      {isOverlay ? (
        <TerminalOverlayHeader
          title={activeTitle}
          subtitle={active?.statusLine ?? undefined}
          actions={headerActions}
        />
      ) : (
        <PageHeader
          title={activeTitle}
          subtitle={active?.statusLine ?? undefined}
          back={
            standalone
              ? {
                  label: "Tailscale",
                  onClick: () => navigate(`tools/tailscale/${encodeURIComponent(props.tag)}`),
                }
              : undefined
          }
          actions={headerActions}
        />
      )}

      {state.sessions.length === 0 && (
        <div className="flex min-h-0 flex-1 items-center justify-center rounded-2xl border border-border bg-card">
          <EmptyState icon={TerminalIcon} title={t("Session closed")} />
        </div>
      )}

      {state.sessions.map((session) => (
        <TerminalSession
          key={session.id}
          session={session.options}
          active={session.id === state.activeID}
          inOverlay={isOverlay}
          onStatusLine={(line) => updateSession(session.id, { statusLine: line })}
          onTitleChange={(title) => updateSession(session.id, { title })}
          onExit={(clean) => {
            updateSession(session.id, { ended: true });
            if (clean) {
              const timer = window.setTimeout(() => {
                exitTimersRef.current.delete(timer);
                removeSession(session.id);
              }, 1000);
              exitTimersRef.current.add(timer);
            }
          }}
        />
      ))}

      <AlertDialog
        open={pendingLeave !== null}
        onOpenChange={(open) => {
          if (!open) {
            setPendingLeave(null);
          }
        }}
      >
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>{pendingLeave?.title ?? t("Close")}</AlertDialogTitle>
            <AlertDialogDescription>
              {pendingLeave?.description ?? activeTitle}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                const pending = pendingLeave;
                setPendingLeave(null);
                pending?.proceed();
              }}
            >
              {t("Close")}
            </AlertDialogAction>
            <AlertDialogCancel>{t("Cancel")}</AlertDialogCancel>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function TerminalSession(props: {
  session: SSHSessionOptions;
  active: boolean;
  inOverlay: boolean;
  onStatusLine: (line: string | null) => void;
  onTitleChange: (title: string) => void;
  onExit: (clean: boolean) => void;
}) {
  const api = useApi();
  const { t } = useI18n();
  const hostRef = useRef<HTMLDivElement>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);

  const isMobile = useIsMobile();
  const keyboardInset = useKeyboardInset();
  const config = useTerminalConfig();
  const { symbolBarAlwaysShow } = config;
  const configRef = useLatestRef(config);
  const [scheme, setScheme] = useState<Scheme>(() => currentScheme());
  const [activeTheme, setActiveTheme] = useState<ITheme>(() => resolveThemeSync(config, scheme));
  const [terminalVersion, setTerminalVersion] = useState(0);
  const [connecting, setConnecting] = useState(true);
  const [banner, setBanner] = useState<string | null>(null);
  const [modifiers, setModifiers] = useState<Modifiers>({ ctrl: "off", alt: "off" });
  const modifiersRef = useLatestRef(modifiers);
  const armedAtRef = useRef<Record<ModKey, number>>({ ctrl: 0, alt: 0 });
  const sendRawRef = useRef<((text: string) => void) | null>(null);

  const tRef = useLatestRef(t);
  const onStatusLineRef = useLatestRef(props.onStatusLine);
  const onTitleChangeRef = useLatestRef(props.onTitleChange);
  const onExitRef = useLatestRef(props.onExit);

  const fitIfVisible = useCallback(() => {
    const host = hostRef.current;
    const fit = fitRef.current;
    if (host && fit && host.clientWidth > 0 && host.clientHeight > 0) {
      fit.fit();
    }
  }, []);

  const remeasureTerminal = useCallback(() => {
    const terminal = terminalRef.current;
    if (!terminal) {
      return;
    }
    // Toggle a semantically identical trailing space so xterm.js v6's strict option equality
    // check triggers CharSizeService.measure() and width-cache invalidation without flicker.
    const current = terminal.options.fontFamily ?? terminalFontFamily(configRef.current);
    const base = current.trimEnd();
    terminal.options.fontFamily = current === base ? `${base} ` : base;
    terminal.clearTextureAtlas();
    fitIfVisible();
  }, [configRef, fitIfVisible]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) {
      return;
    }
    let disposed = false;
    let exited = false;
    const setStatusLine = (line: string | null) => onStatusLineRef.current(line);
    setConnecting(true);
    setBanner(null);
    setStatusLine(null);

    const initialConfig = configRef.current;
    const terminal = new Terminal({
      fontFamily: terminalFontFamily(initialConfig),
      fontSize: terminalFontSize(initialConfig),
      cursorBlink: true,
      theme: resolveThemeSync(initialConfig, currentScheme()),
    });
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    terminal.open(host);
    terminalRef.current = terminal;
    fitRef.current = fit;
    fitIfVisible();
    terminal.focus();
    setTerminalVersion((version) => version + 1);

    const fonts = document.fonts;
    const onFontsLoaded = () => {
      if (!disposed) {
        remeasureTerminal();
      }
    };
    void fonts?.ready.then(onFontsLoaded);
    fonts?.addEventListener?.("loadingdone", onFontsLoaded);

    let ready = false;
    let lastStatus: string | null = null;
    const stream = api.openBidirectionalStream(
      StartedService.method.startTailscaleSSHSession,
      {
        onMessage: (message) => {
          if (disposed) {
            return;
          }
          switch (message.message.case) {
            case "authBanner": {
              const bannerMessage = message.message.value.message.trim();
              if (bannerMessage !== "") {
                setBanner((previous) => {
                  if (!previous) {
                    return bannerMessage;
                  }
                  if (previous.includes(bannerMessage)) {
                    return previous;
                  }
                  return `${previous}\n\n${bannerMessage}`;
                });
              }
              break;
            }
            case "ready":
              ready = true;
              lastStatus = null;
              setStatusLine(null);
              setConnecting(false);
              setBanner(null);
              break;
            case "output":
              terminal.write(message.message.value.data);
              break;
            case "exit": {
              const exit = message.message.value;
              let text = tRef.current("Session exited with code {code}", { code: exit.exitCode });
              if (exit.signal !== "") {
                text += ` ${tRef.current("(signal {signal})", { signal: exit.signal })}`;
              }
              if (exit.errorMessage !== "") {
                text += `: ${exit.errorMessage}`;
              }
              lastStatus = text;
              setStatusLine(text);
              setConnecting(false);
              setBanner(null);
              exited = true;
              onExitRef.current(exit.exitCode === 0 && exit.errorMessage === "");
              break;
            }
            case "error":
              lastStatus = message.message.value.message;
              setStatusLine(lastStatus);
              setConnecting(false);
              setBanner(null);
              break;
          }
        },
        onEnd: (status, error) => {
          if (disposed) {
            return;
          }
          if (status && status.code !== 0) {
            setStatusLine(
              status.message ||
                tRef.current("Stream ended with status {code}", { code: status.code }),
            );
          } else if (error && !ready) {
            setStatusLine(error);
          } else {
            setStatusLine(lastStatus ?? tRef.current("Session closed"));
          }
          setConnecting(false);
          setBanner(null);
          terminal.options.cursorBlink = false;
          if (!exited) {
            exited = true;
            onExitRef.current(false);
          }
        },
      },
    );

    stream.send({
      message: {
        case: "start",
        value: {
          endpointTag: props.session.endpointTag,
          peerAddress: props.session.peerAddress,
          username: props.session.username,
          terminalType: props.session.terminalType,
          columns: terminal.cols,
          rows: terminal.rows,
          hostKeys: props.session.hostKeys,
        },
      },
    });

    const encoder = new TextEncoder();
    const sendRaw = (text: string) => {
      stream.send({
        message: {
          case: "input",
          value: { data: encoder.encode(text) },
        },
      });
    };
    sendRawRef.current = sendRaw;
    const dataSubscription = terminal.onData((data) => {
      const mods = modifiersRef.current;
      if (hasActiveModifier(mods)) {
        sendRaw(encodeText(data, mods));
        setModifiers((current) => consumeArmed(current));
      } else {
        sendRaw(String(data));
      }
    });
    const resizeSubscription = terminal.onResize((size) => {
      stream.send({
        message: {
          case: "resize",
          value: { columns: size.cols, rows: size.rows },
        },
      });
    });
    const titleSubscription = terminal.onTitleChange((title) => {
      onTitleChangeRef.current(title);
    });
    const resizeObserver = new ResizeObserver(() => {
      fitIfVisible();
    });
    resizeObserver.observe(host);

    return () => {
      disposed = true;
      fonts?.removeEventListener?.("loadingdone", onFontsLoaded);
      resizeObserver.disconnect();
      dataSubscription.dispose();
      resizeSubscription.dispose();
      titleSubscription.dispose();
      stream.close();
      terminal.dispose();
      terminalRef.current = null;
      fitRef.current = null;
      sendRawRef.current = null;
    };
  }, [
    api,
    props.session,
    configRef,
    fitIfVisible,
    modifiersRef,
    onExitRef,
    onStatusLineRef,
    onTitleChangeRef,
    remeasureTerminal,
    tRef,
  ]);

  useEffect(() => {
    if (!props.active) {
      return;
    }
    fitIfVisible();
    terminalRef.current?.focus();
  }, [props.active, fitIfVisible]);

  useEffect(() => {
    const observer = new MutationObserver(() => setScheme(currentScheme()));
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const terminal = terminalRef.current;
    if (!terminal || terminalVersion === 0) {
      return;
    }
    const fontFamily = terminalFontFamily(config);
    const fontSize = terminalFontSize(config);
    terminal.options.fontFamily = fontFamily;
    terminal.options.fontSize = fontSize;
    terminal.clearTextureAtlas();
    fitIfVisible();
    let cancelled = false;
    if (typeof document.fonts?.load === "function") {
      void document.fonts
        .load(`${fontSize}px ${fontFamily}`)
        .then(() => {
          if (!cancelled && terminalRef.current === terminal) {
            remeasureTerminal();
          }
        })
        .catch(() => {});
    }
    void resolveTheme(config, scheme).then((theme) => {
      if (cancelled || terminalRef.current !== terminal) {
        return;
      }
      terminal.options.theme = theme;
      setActiveTheme(() => theme);
      fitIfVisible();
    });
    return () => {
      cancelled = true;
    };
  }, [config, scheme, fitIfVisible, remeasureTerminal, terminalVersion]);

  const handleModifier = (mod: ModKey) => {
    const now = Date.now();
    const doubleTap = now - armedAtRef.current[mod] < 300;
    armedAtRef.current[mod] = now;
    setModifiers((current) => armModifier(current, mod, doubleTap));
    terminalRef.current?.focus();
  };

  const handleKey = (key: TerminalKey) => {
    const mods = modifiersRef.current;
    let seq: string | null = null;
    if (key.kind === "special") {
      seq = encodeSpecial(key.id, mods);
    } else if (key.kind === "text") {
      seq = encodeText(key.char, mods);
    }
    if (seq !== null) {
      sendRawRef.current?.(seq);
    }
    setModifiers((current) => consumeArmed(current));
    terminalRef.current?.focus();
  };

  const handlePaste = () => {
    if (typeof navigator.clipboard?.readText !== "function") {
      showError(`${t("Paste")}: ${t("Unavailable")}`);
    } else {
      void navigator.clipboard
        .readText()
        .then((text) => {
          if (text) {
            terminalRef.current?.paste(text);
          }
        })
        .catch(showError);
    }
    setModifiers((current) => consumeArmed(current));
    terminalRef.current?.focus();
  };

  const keyboardVisible = isMobile && keyboardInset > 100;
  const barVisible = props.active && (keyboardVisible || symbolBarAlwaysShow);
  const barFloating = barVisible && keyboardVisible;
  const wrapStyle: CSSProperties = {};
  if (activeTheme.background) {
    wrapStyle.background = activeTheme.background;
  }
  if (barFloating) {
    // TerminalOverlay zeroes its outer pb while the keyboard is open; standalone views subtract AppShell's pb.
    wrapStyle.paddingBottom = props.inOverlay
      ? `${keyboardInset + SYMBOL_BAR_HEIGHT + 8}px`
      : `calc(${keyboardInset + SYMBOL_BAR_HEIGHT + 8}px - max(0.75rem, env(safe-area-inset-bottom, 0px)))`;
  }

  return (
    <TerminalSessionLayout
      active={props.active}
      hostRef={hostRef}
      wrapStyle={Object.keys(wrapStyle).length > 0 ? wrapStyle : undefined}
      connecting={connecting}
      banner={banner}
      connectingLabel={t("Connecting...")}
      barVisible={barVisible}
      barFloating={barFloating}
      keyboardInset={keyboardInset}
      modifiers={modifiers}
      onModifier={handleModifier}
      onKey={handleKey}
      onPaste={handlePaste}
    />
  );
}
