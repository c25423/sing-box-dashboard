import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Loader2 } from "lucide-react";

import {
  loadServersState,
  saveServersState,
  type Server,
  type ServersState,
} from "@/api/config";
import { DaemonApi } from "@/api/daemon";
import { isHttpUrl } from "@/api/format";
import { isTerminalCode, useStream } from "@/api/stream";
import { CapabilitiesContext, makeCapabilities } from "@/app/capabilities";
import {
  ApiContext,
  applyAccent,
  applyTheme,
  loadAccentPreference,
  loadThemePreference,
  locationHashSnapshot,
  navigate,
  saveAccentPreference,
  saveThemePreference,
  subscribeLocationHash,
  useApi,
  watchSystemTheme,
  type AccentPreference,
  type ThemePreference,
} from "@/app/context";
import { clearErrors, dismissError, showError, useCurrentError } from "@/app/errorStore";
import { loadDisableDeprecatedWarnings } from "@/app/deprecatedWarnings";
import { useStreamOutage, useUnaryOnce } from "@/app/hooks";
import { I18nProvider, useI18n } from "@/app/i18n";
import { useLatestRef } from "@/app/useLatest";
import {
  isStartedOnlyToolsSubpage,
  routeFromHash,
  type Route,
} from "@/app/routes";
import { useStandaloneRotationFix } from "@/hooks/useStandaloneRotationFix";
import { cancelTaildropSendsForApi } from "@/lib/taildropSend";
import { AppShell } from "@/components/layout/AppShell";
import { Brand } from "@/components/shared/Brand";
import { CopyButton } from "@/components/shared/CopyButton";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ServiceStatus_Type, type DeprecatedWarning } from "@/gen/daemon/started_service_pb";
import { ConnectionErrorView } from "@/views/ConnectionErrorView";
import { ConnectionsView } from "@/views/ConnectionsView";
import { GroupsView } from "@/views/GroupsView";
import { LogsView } from "@/views/LogsView";
import { OpenConnectView } from "@/views/OpenConnectView";
import { OpenVPNView } from "@/views/OpenVPNView";
import { OverviewView } from "@/views/OverviewView";
import {
  PreferencesView,
  ServersView,
  SettingsView,
  TerminalConfigurationView,
  TerminalThemeEditorView,
  TerminalThemePickerView,
} from "@/views/SettingsView";
import { SetupView } from "@/views/SetupView";
import { TaildropView } from "@/views/TaildropView";
import { TailscaleEndpointView } from "@/views/TailscaleView";
import { TailscaleSSHView } from "@/views/TerminalView";
import { NetworkQualityView, STUNTestView, ToolsView } from "@/views/ToolsView";
import { UsbipView } from "@/views/UsbipView";

export function App() {
  return (
    <I18nProvider>
      <TooltipProvider>
        <WebApp />
        <GlobalErrorDialog />
      </TooltipProvider>
    </I18nProvider>
  );
}

function useAppState() {
  const [serversState, setServersState] = useState<ServersState>(() => loadServersState());
  const [theme, setTheme] = useState<ThemePreference>(() => loadThemePreference());
  const [accent, setAccent] = useState<AccentPreference>(() => loadAccentPreference());
  const locationHash = useSyncExternalStore(
    subscribeLocationHash,
    locationHashSnapshot,
    locationHashSnapshot,
  );
  const route = useMemo(() => routeFromHash(locationHash), [locationHash]);

  const themeRef = useLatestRef(theme);

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  useEffect(() => {
    applyAccent(accent);
  }, [accent]);

  useEffect(() => watchSystemTheme(() => themeRef.current), [themeRef]);
  useStandaloneRotationFix();

  const updateServers = (next: ServersState) => {
    saveServersState(next);
    setServersState(() => next);
  };

  const updateTheme = (next: ThemePreference) => {
    saveThemePreference(next);
    setTheme(() => next);
  };

  const updateAccent = (next: AccentPreference) => {
    saveAccentPreference(next);
    setAccent(() => next);
  };

  return { serversState, updateServers, theme, updateTheme, accent, updateAccent, route };
}

function WebApp() {
  const state = useAppState();

  const activeServer =
    state.serversState.servers.find((server) => server.id === state.serversState.activeId) ?? null;

  useEffect(() => {
    if (!activeServer && location.hash !== "") {
      history.replaceState(null, "", location.pathname + location.search);
    }
  }, [activeServer]);

  if (!activeServer) {
    return (
      <SetupView
        onCreate={(server) => {
          state.updateServers({
            servers: [...state.serversState.servers, server],
            activeId: server.id,
          });
          navigate("overview");
        }}
        theme={state.theme}
        onThemeChange={state.updateTheme}
        accent={state.accent}
        onAccentChange={state.updateAccent}
      />
    );
  }

  return (
    <Shell
      key={`${activeServer.id}:${activeServer.url}:${activeServer.secret}`}
      server={activeServer}
      serversState={state.serversState}
      onServersChange={state.updateServers}
      route={state.route}
      theme={state.theme}
      onThemeChange={state.updateTheme}
      accent={state.accent}
      onAccentChange={state.updateAccent}
    />
  );
}

function GlobalErrorDialog() {
  const { t } = useI18n();
  const message = useCurrentError();

  return (
    <Dialog
      open={message !== null}
      onOpenChange={(open) => {
        if (!open) {
          dismissError();
        }
      }}
    >
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{t("Error")}</DialogTitle>
          <DialogDescription className="break-words whitespace-pre-wrap text-foreground/90">
            {message ?? ""}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" onClick={dismissError}>
            {t("Ok")}
          </Button>
          {message !== null ? (
            <CopyButton value={message} variant="outline" size="default" showLabel />
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

interface ShellProps {
  server: Server;
  serversState: ServersState;
  onServersChange: (state: ServersState) => void;
  route: Route;
  theme: ThemePreference;
  onThemeChange: (theme: ThemePreference) => void;
  accent: AccentPreference;
  onAccentChange: (accent: AccentPreference) => void;
}

function Shell(props: ShellProps) {
  const { language } = useI18n();
  const [api] = useState(
    () =>
      new DaemonApi(
        {
          id: props.server.id,
          name: "",
          url: props.server.url,
          secret: props.server.secret,
        },
        language,
      ),
  );

  useEffect(() => {
    api.setLanguage(language);
  }, [api, language]);

  useEffect(
    () => () => {
      api.dispose();
      cancelTaildropSendsForApi(api);
      clearErrors();
    },
    [api],
  );

  return (
    <ApiContext.Provider value={api}>
      <ShellContent {...props} onRetry={() => api.reconnectNow()} />
    </ApiContext.Provider>
  );
}

function ShellContent(props: ShellProps & { onRetry: () => void }) {
  const api = useApi();
  const { t } = useI18n();
  const route = props.route;
  const serviceStatus = useStream(api.serviceStatus);
  const hasLoadedGroups = useSyncExternalStore(
    api.groups.subscribe,
    () => {
      const snapshot = api.groups.getSnapshot();
      return snapshot.data.loaded && snapshot.data.groups.length > 0;
    },
  );
  const groupsKnown = useSyncExternalStore(
    api.groups.subscribe,
    () => {
      const snapshot = api.groups.getSnapshot();
      return snapshot.data.loaded || snapshot.phase === "error";
    },
  );
  const reportedFatalError = useRef<string | null>(null);

  const serviceStatusType = serviceStatus.data.status?.status;
  const fatalError =
    serviceStatusType === ServiceStatus_Type.FATAL
      ? serviceStatus.data.status?.errorMessage || t("Service failed to start")
      : null;

  useEffect(() => {
    if (fatalError === null) {
      reportedFatalError.current = null;
      return;
    }
    if (reportedFatalError.current !== fatalError) {
      reportedFatalError.current = fatalError;
      showError(fatalError);
    }
  }, [fatalError]);

  const lostError = useStreamOutage(
    serviceStatus,
    isTerminalCode(serviceStatus.errorCode) || serviceStatus.data.status === null,
  );

  useEffect(() => {
    // Reconnect after a noticeable background pause to recover half-open iOS TCP sockets cleanly.
    const RESUME_RECONNECT_THRESHOLD_MS = 5_000;
    let hiddenAt: number | null = document.hidden ? Date.now() : null;
    const onVisibilityChange = () => {
      if (document.hidden) {
        hiddenAt = Date.now();
        return;
      }
      const hiddenDuration = hiddenAt !== null ? Date.now() - hiddenAt : 0;
      hiddenAt = null;
      if (hiddenDuration >= RESUME_RECONNECT_THRESHOLD_MS) {
        api.reconnectNow();
      } else {
        api.retryNow();
      }
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        api.reconnectNow();
      } else {
        api.retryNow();
      }
    };
    const onOnline = () => {
      api.reconnectNow();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("pageshow", onPageShow);
    window.addEventListener("online", onOnline);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("pageshow", onPageShow);
      window.removeEventListener("online", onOnline);
    };
  }, [api]);

  const reachable = serviceStatus.phase === "active";
  const serverInfo = useUnaryOnce(() => api.serverInfo(), reachable);
  const capabilities = useMemo(
    () => makeCapabilities(serverInfo?.apiVersion ?? null),
    [serverInfo],
  );

  const started = serviceStatusType === ServiceStatus_Type.STARTED;
  const hasGroups = started && hasLoadedGroups;
  const known = serviceStatus.phase !== "connecting" || serviceStatus.data.status !== null;

  useEffect(() => {
    if (!known) {
      return;
    }
    const invisible =
      (route.page === "groups" && (!started || (groupsKnown && !hasGroups))) ||
      (route.page === "connections" && !started) ||
      (isStartedOnlyToolsSubpage(route.page) && !started) ||
      (route.page === "tools/usbip" && capabilities.ready && !capabilities.supports("usbip")) ||
      (route.page === "tools/tailscale/taildrop" &&
        capabilities.ready &&
        !capabilities.supports("taildrop")) ||
      ((route.page === "tools/openconnect" || route.page === "tools/openvpn") &&
        capabilities.ready &&
        !capabilities.supports("openVpnAndOpenConnect"));
    if (invisible) {
      navigate(isStartedOnlyToolsSubpage(route.page) ? "tools" : "overview", { force: true });
    }
  }, [known, started, groupsKnown, hasGroups, route, capabilities]);

  if (lostError !== null) {
    return (
      <ConnectionErrorView
        server={props.server}
        error={lostError}
        errorCode={serviceStatus.errorCode}
        reconnecting={serviceStatus.phase === "connecting" || serviceStatus.reconnecting}
        onRetry={props.onRetry}
        serversState={props.serversState}
        onServersChange={props.onServersChange}
      />
    );
  }

  if (serviceStatus.data.status === null) {
    return (
      <div className="flex h-(--app-height) w-full flex-col items-center justify-center gap-5 bg-background">
        <Brand />
        <Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden="true" />
      </div>
    );
  }

  return (
    <CapabilitiesContext.Provider value={capabilities}>
      <AppShell
        route={route}
        coreVersion={serverInfo?.version ?? null}
        serversState={props.serversState}
        onServersChange={props.onServersChange}
        connected={reachable}
        started={started}
        hasGroups={hasGroups}
        capabilities={capabilities}
        reconnecting={serviceStatus.phase !== "active"}
      >
        {route.page === "overview" && <OverviewView />}
        {route.page === "groups" && <GroupsView />}
        {route.page === "connections" && <ConnectionsView />}
        {route.page === "logs" && <LogsView />}
        {route.page === "tools" && <ToolsView />}
        {route.page === "tools/network-quality" && <NetworkQualityView />}
        {route.page === "tools/stun" && <STUNTestView />}
        {route.page === "tools/tailscale" && (
          <TailscaleEndpointView key={route.tag} tag={route.tag} />
        )}
        {route.page === "tools/tailscale/ssh" && (
          <TailscaleSSHView
            key={`${route.tag}/${route.peerID}/${route.username}/${route.terminalType}`}
            tag={route.tag}
            peerID={route.peerID}
            username={route.username}
            terminalType={route.terminalType}
          />
        )}
        {route.page === "tools/tailscale/taildrop" && <TaildropView tag={route.tag} />}
        {route.page === "tools/usbip" && <UsbipView tag={route.tag} />}
        {route.page === "tools/openconnect" && <OpenConnectView tag={route.tag} />}
        {route.page === "tools/openvpn" && <OpenVPNView tag={route.tag} />}
        {route.page === "settings" && <SettingsView />}
        {route.page === "settings/preferences" && (
          <PreferencesView
            theme={props.theme}
            onThemeChange={props.onThemeChange}
            accent={props.accent}
            onAccentChange={props.onAccentChange}
            coreVersion={serverInfo?.version ?? null}
          />
        )}
        {route.page === "settings/preferences/terminal" && <TerminalConfigurationView />}
        {route.page === "settings/preferences/terminal/theme" && (
          <TerminalThemePickerView scheme={route.scheme} />
        )}
        {route.page === "settings/preferences/terminal/custom" && (
          <TerminalThemeEditorView key={route.scheme} scheme={route.scheme} />
        )}
        {route.page === "settings/servers" && (
          <ServersView serversState={props.serversState} onServersChange={props.onServersChange} />
        )}
      </AppShell>
      {started && route.page !== "tools/tailscale/ssh" ? <DeprecatedWarningsGate /> : null}
    </CapabilitiesContext.Provider>
  );
}

function DeprecatedWarningsGate() {
  const api = useApi();
  const disabled = loadDisableDeprecatedWarnings();
  const warnings = useUnaryOnce(() => api.getDeprecatedWarnings(), !disabled);
  const [index, setIndex] = useState(0);
  const [visible, setVisible] = useState(true);
  const timerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    },
    [],
  );

  const current = warnings?.[index];
  if (disabled || !current || !visible) {
    return null;
  }

  return (
    <DeprecatedWarningDialog
      warning={current}
      onDismiss={() => {
        setVisible(false);
        timerRef.current = window.setTimeout(() => {
          timerRef.current = null;
          setIndex((value) => value + 1);
          setVisible(true);
        }, 300);
      }}
    />
  );
}

function DeprecatedWarningDialog(props: { warning: DeprecatedWarning; onDismiss: () => void }) {
  const { t } = useI18n();

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          props.onDismiss();
        }
      }}
    >
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{t("Deprecated Warning")}</DialogTitle>
          <DialogDescription className="break-words whitespace-pre-wrap text-foreground/90">
            {props.warning.message}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          {isHttpUrl(props.warning.migrationLink) ? (
            <Button
              nativeButton={false}
              render={<a href={props.warning.migrationLink} target="_blank" rel="noreferrer" />}
              onClick={props.onDismiss}
            >
              {t("Documentation")}
            </Button>
          ) : null}
          <Button
            type="button"
            variant={isHttpUrl(props.warning.migrationLink) ? "outline" : "default"}
            onClick={props.onDismiss}
          >
            {t("Ok")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
