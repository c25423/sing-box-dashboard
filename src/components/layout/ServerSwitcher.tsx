import { ChevronDown } from "lucide-react";

import { serverDisplayName, type ServersState } from "@/api/config";
import { navigate, runWithNavigationGuard } from "@/app/context";
import { useI18n } from "@/app/i18n";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

const MENU_COLLISION_PADDING = { top: 12, bottom: 12, left: 8, right: 8 } as const;

export interface ServerSwitcherProps {
  serversState: ServersState;
  onServersChange: (state: ServersState) => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  onAction?: () => void;
}

export function ServerSwitcher({
  serversState,
  onServersChange,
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
    <div className="px-2.5 pt-2.5">
      <DropdownMenu open={open} onOpenChange={onOpenChange}>
        <DropdownMenuTrigger
          aria-label={`${t("Server")}: ${activeName}`}
          title={activeName}
          className="flex h-9 w-full min-w-0 cursor-pointer items-center justify-between gap-2 rounded-full border border-transparent bg-input/50 px-3.5 py-1.5 text-sm leading-5 font-normal whitespace-nowrap text-sidebar-foreground transition-[color,background-color,box-shadow,border-color] outline-none select-none hover:bg-input/80 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/30 data-popup-open:bg-input/80 dark:bg-input/80 dark:hover:bg-input dark:data-popup-open:bg-input [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4"
        >
          <bdi className="block min-w-0 flex-auto truncate text-left rtl:text-right">
            {activeName}
          </bdi>
          <ChevronDown className="size-4 text-muted-foreground" aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          side="top"
          align="start"
          sideOffset={6}
          collisionPadding={MENU_COLLISION_PADDING}
          className="flex w-(--anchor-width) min-w-0 flex-col overflow-hidden p-0"
        >
          <div className="min-h-0 flex-auto overflow-x-hidden overflow-y-auto overscroll-y-contain scroll-py-1 p-1">
            <DropdownMenuRadioGroup
              aria-label={t("Servers")}
              value={active.id}
              onValueChange={(nextId: unknown) => {
                if (typeof nextId === "string" && nextId !== active.id) {
                  runWithNavigationGuard(() => {
                    onServersChange({ ...serversState, activeId: nextId });
                  });
                }
                onAction?.();
              }}
            >
              {servers.map((server) => (
                <DropdownMenuRadioItem key={server.id} value={server.id} closeOnClick>
                  <bdi className="block min-w-0 truncate">{serverDisplayName(server)}</bdi>
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </div>
          <DropdownMenuSeparator className="mx-0 my-0 shrink-0" />
          <div className="shrink-0 p-1">
            <DropdownMenuItem
              className="text-muted-foreground"
              onClick={() => {
                navigate("settings/servers");
                onAction?.();
              }}
            >
              <span className="min-w-0 flex-1 truncate">{t("Manage")}</span>
            </DropdownMenuItem>
          </div>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
