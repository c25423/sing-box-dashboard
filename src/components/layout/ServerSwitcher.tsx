import { Check, ChevronsUpDown, Power, Settings } from "lucide-react";

import { serverDisplayName, type ServersState } from "@/api/config";
import { formatDateTime, formatUptime } from "@/api/format";
import { navigate, runWithNavigationGuard, useApi, useNow } from "@/app/context";
import { useUnaryOnce } from "@/app/hooks";
import { useI18n } from "@/app/i18n";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

export interface ServerSwitcherProps {
  serversState: ServersState;
  onServersChange: (state: ServersState) => void;
  connected: boolean;
  started: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  onAction?: () => void;
}

function ServerUptime() {
  const api = useApi();
  const { t, language } = useI18n();
  const now = useNow();
  const startedAt = useUnaryOnce(() => api.getStartedAt());

  if (startedAt === null) {
    return null;
  }

  return (
    <span
      className="tabular-mono inline-flex items-center gap-1 text-[11px] text-muted-foreground"
      dir="ltr"
      title={`${t("Uptime")} — ${formatDateTime(startedAt, language)}`}
    >
      <Power className="size-2.5 shrink-0" aria-hidden="true" />
      <span>{formatUptime(startedAt, now)}</span>
    </span>
  );
}

function StatusDot({ connected, className }: { connected: boolean; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "size-2 shrink-0 rounded-full transition-colors",
        connected ? "bg-status-good" : "bg-muted-foreground/40",
        className,
      )}
    />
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
              className="flex w-full items-center gap-2.5 rounded-2xl px-2.5 py-2 text-start transition-colors outline-none hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-sidebar-ring data-popup-open:bg-sidebar-accent"
            />
          }
        >
          <StatusDot connected={connected} />
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="truncate text-sm font-semibold text-sidebar-foreground">
              {activeName}
            </span>
            {started ? <ServerUptime /> : null}
          </div>
          <ChevronsUpDown className="size-3.5 shrink-0 text-muted-foreground" />
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="start" sideOffset={8} className="min-w-52">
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
            <span>{t("Manage servers...")}</span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
