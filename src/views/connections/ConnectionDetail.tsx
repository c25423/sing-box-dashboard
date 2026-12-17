import { ArrowDown, ArrowUp, X } from "lucide-react";

import type { ConnectionRow } from "@/api/daemon";
import { formatBytes, formatDateTime, formatDurationMs } from "@/api/format";
import { useApi } from "@/app/context";
import { showError } from "@/app/errorStore";
import { useI18n } from "@/app/i18n";
import { CopyButton } from "@/components/shared/CopyButton";
import {
  DetailDialog,
  DetailFieldSection,
  DetailStatusBadge,
  useRetainedValue,
  type DetailField,
} from "@/components/shared/DetailDialog";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { connectionDurationMs, formatDetailProcess } from "./connectionModel";

export interface ConnectionDetailProps {
  row: ConnectionRow | null;
  now: number;
  onClose: () => void;
  onCloseConnection?: (id: string) => void;
}

export function ConnectionDetail({
  row,
  now,
  onClose,
  onCloseConnection,
}: ConnectionDetailProps) {
  const api = useApi();
  const { t, language } = useI18n();
  const displayRow = useRetainedValue(row);
  const active = displayRow !== null && displayRow.closedAt === null;

  const badge = displayRow ? (
    <DetailStatusBadge tone={active ? "good" : "bad"}>
      {active ? t("Active") : t("Closed")}
    </DetailStatusBadge>
  ) : undefined;

  const footer =
    displayRow && active ? (
      <Button
        type="button"
        variant="destructive"
        className="w-full"
        onClick={() => {
          if (!row) {
            return;
          }
          if (onCloseConnection) {
            onCloseConnection(row.connection.id);
          } else {
            void api.closeConnection(row.connection.id).catch(showError);
          }
          onClose();
        }}
      >
        <X className="size-4" />
        <span>{t("Close connection")}</span>
      </Button>
    ) : undefined;

  return (
    <DetailDialog
      open={row !== null}
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
      title={t("Connection")}
      badge={badge}
      footer={footer}
    >
      {displayRow ? (
        <ConnectionDetailBody row={displayRow} now={now} language={language} />
      ) : null}
    </DetailDialog>
  );
}

function ConnectionDetailBody({
  row,
  now,
  language,
}: {
  row: ConnectionRow;
  now: number;
  language: string;
}) {
  const { t } = useI18n();
  const connection = row.connection;
  const active = row.closedAt === null;
  const duration = formatDurationMs(connectionDurationMs(row, now));

  const chain = [...connection.chainList].reverse();

  const metadataFields: DetailField[] = (
    [
      { id: "inbound", label: t("Inbound"), value: connection.inbound, dir: "auto" },
      { id: "inboundType", label: t("Inbound type"), value: connection.inboundType, dir: "ltr" },
      {
        id: "ipVersion",
        label: t("IP version"),
        value: connection.ipVersion > 0 ? `IPv${connection.ipVersion}` : "",
        dir: "ltr",
      },
      {
        id: "network",
        label: t("Network"),
        value: connection.network.toUpperCase(),
        dir: "ltr",
      },
      {
        id: "source",
        label: t("Source"),
        value: connection.source,
        copyable: true,
        dir: "ltr",
      },
      {
        id: "destination",
        label: t("Destination"),
        value: connection.destination,
        copyable: true,
        dir: "ltr",
      },
      {
        id: "domain",
        label: t("Domain"),
        value: connection.domain,
        copyable: true,
        dir: "auto",
      },
      { id: "protocol", label: t("Protocol"), value: connection.protocol, dir: "ltr" },
      { id: "user", label: t("User"), value: connection.user, dir: "auto" },
      {
        id: "fromOutbound",
        label: t("From outbound"),
        value: connection.fromOutbound,
        dir: "auto",
      },
      {
        id: "rule",
        label: t("Matched rule"),
        value: connection.rule,
        copyable: true,
        dir: "auto",
      },
      { id: "outbound", label: t("Outbound"), value: connection.outbound, dir: "auto" },
      {
        id: "outboundType",
        label: t("Outbound type"),
        value: connection.outboundType,
        dir: "ltr",
      },
      {
        id: "chain",
        label: t("Chain"),
        value: chain.length > 1 ? chain.join(" / ") : "",
        copyable: true,
        dir: "auto",
      },
    ] satisfies DetailField[]
  ).filter((field) => field.value !== "");

  const processLabel = connection.processInfo ? formatDetailProcess(connection.processInfo) : "";
  const processPackages = connection.processInfo
    ? connection.processInfo.packageNames
        .map((pkg) => pkg.trim())
        .filter((pkg) => pkg !== "")
        .join(", ")
    : "";
  const processUser = connection.processInfo?.userName.trim() ?? "";

  const processFields: DetailField[] = (
    [
      {
        id: "process",
        label: t("Process"),
        value: processLabel,
        copyable: connection.processInfo?.processPath.trim() !== "",
        dir: "auto",
      },
      { id: "app", label: t("App"), value: processPackages, copyable: true, dir: "ltr" },
      { id: "user", label: t("User"), value: processUser, dir: "auto" },
    ] satisfies DetailField[]
  ).filter((field) => field.value !== "");

  return (
    <div className="flex flex-col gap-5">
      {/* Copyable Connection ID header pill */}
      <div className="flex items-center justify-between gap-2 rounded-xl border border-border/60 bg-muted/50 px-3 py-2">
        <span
          className="min-w-0 flex-1 break-all font-mono text-xs text-muted-foreground select-all"
          dir="ltr"
        >
          {connection.id}
        </span>
        <CopyButton value={connection.id} className="shrink-0" />
      </div>

      {/* Traffic summary card */}
      <section className="flex flex-col gap-2">
        <h3 className="px-1 text-xs font-semibold tracking-wider text-muted-foreground uppercase">
          {t("Traffic")}
        </h3>
        <div className="rounded-2xl border border-border/60 bg-muted/30 p-3.5">
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1 rounded-xl bg-background/70 px-3 py-2.5 ring-1 ring-border/50">
              <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <ArrowDown className="size-3.5 text-status-good" aria-hidden="true" />
                <span>{t("Download")}</span>
              </div>
              {active ? (
                <>
                  <div className="tabular-mono text-sm font-semibold text-foreground" dir="ltr">
                    {formatBytes(row.downlinkRate)}/s
                  </div>
                  <div className="tabular-mono text-xs text-muted-foreground" dir="ltr">
                    {formatBytes(row.downlinkTotal)}
                  </div>
                </>
              ) : (
                <div className="tabular-mono text-sm font-semibold text-foreground" dir="ltr">
                  {formatBytes(row.downlinkTotal)}
                </div>
              )}
            </div>

            <div className="flex flex-col gap-1 rounded-xl bg-background/70 px-3 py-2.5 ring-1 ring-border/50">
              <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <ArrowUp className="size-3.5 text-status-info" aria-hidden="true" />
                <span>{t("Upload")}</span>
              </div>
              {active ? (
                <>
                  <div className="tabular-mono text-sm font-semibold text-foreground" dir="ltr">
                    {formatBytes(row.uplinkRate)}/s
                  </div>
                  <div className="tabular-mono text-xs text-muted-foreground" dir="ltr">
                    {formatBytes(row.uplinkTotal)}
                  </div>
                </>
              ) : (
                <div className="tabular-mono text-sm font-semibold text-foreground" dir="ltr">
                  {formatBytes(row.uplinkTotal)}
                </div>
              )}
            </div>
          </div>

          <Separator className="my-3 bg-border/60" />

          <dl className="flex flex-col gap-2 text-xs">
            <div className="flex items-center justify-between gap-3">
              <dt className="shrink-0 text-muted-foreground">{t("Created at")}</dt>
              <dd className="tabular-mono text-end text-foreground">
                <bdi dir="ltr">{formatDateTime(Number(connection.createdAt), language)}</bdi>
              </dd>
            </div>
            {row.closedAt !== null ? (
              <div className="flex items-center justify-between gap-3">
                <dt className="shrink-0 text-muted-foreground">{t("Closed at")}</dt>
                <dd className="tabular-mono text-end text-foreground">
                  <bdi dir="ltr">{formatDateTime(row.closedAt, language)}</bdi>
                </dd>
              </div>
            ) : null}
            <div className="flex items-center justify-between gap-3">
              <dt className="shrink-0 text-muted-foreground">{t("Duration")}</dt>
              <dd className="tabular-mono text-end font-semibold text-foreground">
                <bdi dir="ltr">{duration}</bdi>
              </dd>
            </div>
          </dl>
        </div>
      </section>

      {/* Metadata section */}
      <DetailFieldSection title={t("Metadata")} fields={metadataFields} />

      {/* Process section */}
      <DetailFieldSection title={t("Process")} fields={processFields} />
    </div>
  );
}
