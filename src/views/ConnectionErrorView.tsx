import type { Code } from "@connectrpc/connect";
import { useState } from "react";
import { AlertTriangle, ChevronRight, CloudOff, Loader2, Plus, Server as ServerIcon } from "lucide-react";

import {
  removeServer,
  serverDisplayName,
  upsertServer,
  type Server,
  type ServersState,
} from "@/api/config";
import { useDiagnosedConnectError } from "@/app/connectError";
import { useI18n } from "@/app/i18n";
import { Brand } from "@/components/shared/Brand";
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
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { ServerDialog } from "./SettingsView";

export function ConnectionErrorView(props: {
  server: Server;
  error: string;
  errorCode?: Code;
  reconnecting: boolean;
  onRetry: () => void;
  serversState: ServersState;
  onServersChange: (state: ServersState) => void;
}) {
  const { t } = useI18n();
  const [dialogMode, setDialogMode] = useState<"edit" | "new" | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<Server | null>(null);
  const errorDetail = useDiagnosedConnectError(props.error, props.server.url, props.errorCode);
  const { servers } = props.serversState;
  const others = servers.filter((server) => server.id !== props.server.id);

  const saveServer = (server: Server) => {
    const next = upsertServer(props.serversState, server);
    props.onServersChange(dialogMode === "new" ? { ...next, activeId: server.id } : next);
    setDialogMode(null);
  };

  const deleteServer = (id: string) => {
    props.onServersChange(removeServer(props.serversState, id));
    setDialogMode(null);
  };

  return (
    <div className="flex min-h-(--app-height) w-full flex-col overflow-y-auto bg-muted/30 pt-[calc(1.5rem+env(safe-area-inset-top,0px))] pr-[calc(1rem+env(safe-area-inset-right,0px))] pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))] pl-[calc(1rem+env(safe-area-inset-left,0px))]">
      <Card className="mx-auto my-auto w-full max-w-md gap-5">
        <CardHeader className="pb-0">
          <Brand />
        </CardHeader>

        <CardContent className="space-y-4">
          <div className="flex items-start gap-3">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-destructive/10 text-destructive">
              <CloudOff className="size-5" aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <h1 className="text-2xl leading-8 font-semibold tracking-[-0.02em] text-foreground">
                {t("Connection failed")}
              </h1>
              <div className="mt-0.5 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-sm">
                <span className="truncate font-semibold text-foreground" dir="auto">
                  {serverDisplayName(props.server)}
                </span>
                <span className="tabular-mono truncate text-xs text-muted-foreground" dir="ltr">
                  {props.server.url}
                </span>
              </div>
            </div>
          </div>

          {errorDetail !== null ? (
            <Alert variant="destructive">
              <AlertTriangle className="size-4" />
              <AlertDescription className="break-words text-destructive">
                {errorDetail}
              </AlertDescription>
            </Alert>
          ) : null}

          <div className="flex flex-col gap-2">
            <Button
              type="button"
              disabled={props.reconnecting}
              onClick={props.onRetry}
              className="w-full"
            >
              {props.reconnecting ? <Loader2 className="size-4 animate-spin" /> : null}
              <span>{props.reconnecting ? t("Reconnecting...") : t("Retry")}</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => setDialogMode("edit")}
              className="w-full"
            >
              {t("Edit Server")}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => setDialogMode("new")}
              className="w-full"
            >
              <Plus className="size-4" />
              <span>{t("New Server")}</span>
            </Button>
          </div>

          {others.length > 0 ? (
            <>
              <Separator />
              <div className="space-y-2">
                <div className="text-xs leading-4 font-semibold tracking-[0.06em] text-muted-foreground uppercase">
                  {t("Switch to another server")}
                </div>
                <div className="divide-y divide-border/60 overflow-hidden rounded-2xl border border-border/70 bg-background/60">
                  {others.map((server) => (
                    <button
                      key={server.id}
                      type="button"
                      onClick={() => props.onServersChange({ servers, activeId: server.id })}
                      className="flex w-full items-center gap-2.5 px-3 py-2.5 text-start transition-colors outline-none hover:bg-muted/60 focus-visible:bg-muted/60"
                    >
                      <ServerIcon
                        className="size-3.5 shrink-0 text-muted-foreground"
                        aria-hidden="true"
                      />
                      <span
                        className="min-w-0 truncate text-sm font-semibold text-foreground"
                        dir="auto"
                      >
                        {serverDisplayName(server)}
                      </span>
                      <span
                        className="tabular-mono ms-auto max-w-40 truncate text-xs text-muted-foreground"
                        dir="ltr"
                      >
                        {server.url}
                      </span>
                      <ChevronRight
                        className="size-3.5 shrink-0 text-muted-foreground rtl:rotate-180"
                        aria-hidden="true"
                      />
                    </button>
                  ))}
                </div>
              </div>
            </>
          ) : null}
        </CardContent>
      </Card>

      {dialogMode !== null ? (
        <ServerDialog
          key={dialogMode}
          server={dialogMode === "edit" ? props.server : null}
          canDelete={dialogMode === "edit"}
          onSave={saveServer}
          onDelete={() => {
            setDialogMode(null);
            setConfirmDelete(props.server);
          }}
          onClose={() => setDialogMode(null)}
        />
      ) : null}

      <AlertDialog
        open={confirmDelete !== null}
        onOpenChange={(open) => {
          if (!open) {
            setConfirmDelete(null);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("Delete")}</AlertDialogTitle>
            <AlertDialogDescription>
              {confirmDelete ? (
                <span className="inline-flex flex-wrap items-baseline gap-1.5">
                  <span className="font-semibold text-foreground" dir="auto">
                    {serverDisplayName(confirmDelete)}
                  </span>
                  <span className="tabular-mono text-xs" dir="ltr">
                    ({confirmDelete.url})
                  </span>
                </span>
              ) : null}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (confirmDelete) {
                  deleteServer(confirmDelete.id);
                  setConfirmDelete(null);
                }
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
