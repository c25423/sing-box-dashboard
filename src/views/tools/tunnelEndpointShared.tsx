import { AlertTriangle, Loader2 } from "lucide-react";

import { useI18n, type Translate } from "@/app/i18n";
import { DetailRow, DetailSection, type DetailField } from "@/components/shared/DetailDialog";
import { Alert, AlertDescription } from "@/components/ui/alert";

export function TunnelErrorAlert({ message }: { message: string }) {
  return (
    <Alert variant="destructive">
      <AlertTriangle className="size-4" />
      <AlertDescription className="min-w-0 wrap-anywhere text-destructive">
        {message}
      </AlertDescription>
    </Alert>
  );
}

export function buildTunnelAddressFields(
  info: { ipv4: string[]; ipv6: string[]; dns: string[] },
  t: Translate,
): DetailField[] {
  return (
    [
      {
        id: "ipv4",
        label: t("IPv4"),
        value: info.ipv4.filter(Boolean).join(", "),
        copyable: true,
        dir: "ltr",
      },
      {
        id: "ipv6",
        label: t("IPv6"),
        value: info.ipv6.filter(Boolean).join(", "),
        copyable: true,
        dir: "ltr",
      },
      {
        id: "dns",
        label: t("DNS"),
        value: info.dns.filter(Boolean).join(", "),
        copyable: true,
        dir: "ltr",
      },
    ] satisfies DetailField[]
  ).filter((field) => field.value !== "");
}

export function TunnelStatusFallbackSection({
  endpointTag,
  state,
  stateText,
}: {
  endpointTag: string;
  state: string;
  stateText: string;
}) {
  const { t } = useI18n();

  return (
    <DetailSection title={t("Status")}>
      {endpointTag !== "" && <DetailRow label={t("Endpoint")} value={endpointTag} dir="auto" />}
      <DetailRow
        label={t("State")}
        value={
          state === "connecting" ? (
            <span className="inline-flex items-center justify-end gap-1.5">
              <Loader2 className="size-3.5 animate-spin text-muted-foreground" />
              <span>{stateText || t("Connecting...")}</span>
            </span>
          ) : (
            stateText || state || t("Unknown")
          )
        }
      />
    </DetailSection>
  );
}
