import { Check, ChevronsUpDown, Settings } from "lucide-react";
import { useEffect, useState } from "react";

import { serverDisplayName, type ServersState } from "@/api/config";
import { formatDateTime, formatUptime } from "@/api/format";
import { navigate, runWithNavigationGuard, useApi } from "@/app/context";
import { useTick } from "@/app/hooks";
import { useI18n } from "@/app/i18n";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

const MENU_COLLISION_PADDING = { top: 12, bottom: 12, left: 8, right: 8 } as const;

export interface ServerSwitcherProps {
  serversState: ServersState;
  onServersChange: (state: ServersState) => void;
  connected: boolean;
  started: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  onAction?: () => void;
}

function StatusDot({ connected }: { connected: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "size-1.5 shrink-0 rounded-full transition-colors",
        connected ? "bg-status-good" : "bg-muted-foreground/40",
      )}
    />
  );
}

function ServerConnectionStatus({ connected }: { connected: boolean }) {
  const { t } = useI18n();
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5 text-[11px] leading-4 text-muted-foreground">
      <StatusDot connected={connected} />
      <span className="truncate">{connected ? t("Connected") : t("Reconnecting...")}</span>
    </span>
  );
}

type UptimeState =
  | { status: "pending" }
  | { status: "ready"; startedAt: number }
  | { status: "unavailable" };

function ServerUptime() {
  const api = useApi();
  const { t, language } = useI18n();
  const [state, setState] = useState<UptimeState>({ status: "pending" });
  const now = useTick(1000, state.status === "ready");

  useEffect(() => {
    const controller = new AbortController();
    api.getStartedAt(controller.signal).then(
      (startedAt) => {
        if (!controller.signal.aborted) {
          setState(
            Number.isFinite(startedAt) && startedAt > 0
              ? { status: "ready", startedAt }
              : { status: "unavailable" },
          );
        }
      },
      () => {
        if (!controller.signal.aborted) {
          setState({ status: "unavailable" });
        }
      },
    );
    return () => {
      controller.abort();
    };
  }, [api]);

  if (state.status === "pending") {
    return (
      <span className="inline-flex h-4 items-center">
        <StatusDot connected />
      </span>
    );
  }

  if (state.status === "unavailable") {
    return <ServerConnectionStatus connected />;
  }

  return (
    <span
      className="inline-flex min-w-0 items-center gap-1.5 text-[11px] leading-4 text-muted-foreground"
      title={`${t("Uptime")} — ${formatDateTime(state.startedAt, language)}`}
    >
      <StatusDot connected />
      <span className="tabular-mono truncate" dir="ltr">
        {formatUptime(state.startedAt, now)}
      </span>
    </span>
  );
}

export function ServerSwitcher({
  serversState,
  onServersChange,
  connected,
  started,
  open,
  onOpenChange,
  onAction,
}: ServerSwitcherProps) {
  const { t } = useI18n();
  const { servers, activeId } = serversState;
  const active = servers.find((server) => server.id === activeId);

  if (!active) {
    return null;
  }

  const activeName = serverDisplayName(active);

  return (
    <div className="border-t border-sidebar-border p-2.5">
      <DropdownMenu open={open} onOpenChange={onOpenChange}>
        <DropdownMenuTrigger
          render={
            <button
              type="button"
              className="flex w-full items-center gap-2.5 rounded-2xl px-3 py-2 text-start transition-colors outline-none hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-sidebar-ring data-popup-open:bg-sidebar-accent"
            />
          }
        >
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="truncate text-sm font-semibold text-sidebar-foreground">
              {activeName}
            </span>
            {connected && started ? (
              <ServerUptime key={active.id} />
            ) : (
              <ServerConnectionStatus connected={connected} />
            )}
          </div>
          <ChevronsUpDown className="size-3.5 shrink-0 text-muted-foreground" />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          side="top"
          align="start"
          sideOffset={8}
          collisionPadding={MENU_COLLISION_PADDING}
          className="w-(--anchor-width) min-w-0"
        >
          {servers.map((server) => {
            const isActive = server.id === activeId;
            return (
              <DropdownMenuItem
                key={server.id}
                onClick={() => {
                  if (!isActive) {
                    runWithNavigationGuard(() => {
                      onServersChange({ ...serversState, activeId: server.id });
                    });
                  }
                  onAction?.();
                }}
              >
                <span className="flex size-4 shrink-0 items-center justify-center">
                  {isActive ? <Check className="size-3.5 text-primary" /> : null}
                </span>
                <span className={cn("min-w-0 flex-1 truncate", isActive && "font-semibold")}>
                  {serverDisplayName(server)}
                </span>
              </DropdownMenuItem>
            );
          })}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onClick={() => {
              navigate("settings/servers");
              onAction?.();
            }}
          >
            <Settings className="size-4 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate">{t("Manage servers...")}</span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
