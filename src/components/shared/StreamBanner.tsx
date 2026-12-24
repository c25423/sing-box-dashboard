import type { ReactNode } from "react";
import { AlertTriangle, Loader2, type LucideIcon } from "lucide-react";

import { isTerminalCode, type StreamSnapshot } from "@/api/stream";
import { useStreamOutage } from "@/app/hooks";
import { useI18n } from "@/app/i18n";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { cn } from "@/lib/utils";
import { EmptyState } from "./EmptyState";

export interface StreamErrorBannerProps {
  error: string | null;
  className?: string;
}

export function StreamErrorBanner({ error, className }: StreamErrorBannerProps) {
  if (error === null) {
    return null;
  }
  return (
    <Alert variant="destructive" className={cn("shrink-0", className)}>
      <AlertTriangle className="size-4" />
      <AlertDescription className="break-words text-destructive">{error}</AlertDescription>
    </Alert>
  );
}

export interface StreamBannerProps {
  snapshot: StreamSnapshot<unknown>;
  className?: string;
}

export function StreamBanner({ snapshot, className }: StreamBannerProps) {
  const outage = useStreamOutage(snapshot, isTerminalCode(snapshot.errorCode));
  return <StreamErrorBanner error={outage} className={className} />;
}

export interface StreamStatesProps {
  snapshot: StreamSnapshot<unknown>;
  loaded: boolean;
  empty: boolean;
  emptyIcon?: LucideIcon | ReactNode;
  emptyMessage: string;
  emptyDescription?: ReactNode;
  className?: string;
}

export function StreamStates({
  snapshot,
  loaded,
  empty,
  emptyIcon,
  emptyMessage,
  emptyDescription,
  className,
}: StreamStatesProps) {
  const { t } = useI18n();
  const outage = useStreamOutage(snapshot, isTerminalCode(snapshot.errorCode));
  return (
    <>
      <StreamErrorBanner error={outage} className={className} />
      {!loaded && outage === null ? (
        <EmptyState icon={<Loader2 className="size-5 animate-spin" />}>
          {t("Loading...")}
        </EmptyState>
      ) : null}
      {loaded && empty ? (
        <EmptyState
          icon={emptyIcon}
          title={emptyMessage}
          description={emptyDescription}
        />
      ) : null}
    </>
  );
}
