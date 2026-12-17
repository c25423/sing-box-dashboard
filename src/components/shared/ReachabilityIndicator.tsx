import { useEffect, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, Loader2 } from "lucide-react";

import { normalizeServerUrl } from "@/api/config";
import { useDiagnosedConnectError } from "@/app/connectError";
import { useI18n } from "@/app/i18n";
import { probeServerReachable } from "@/lib/reachability";
import { cn } from "@/lib/utils";

export type ReachabilityStatus = "idle" | "checking" | "online" | "offline";

export interface Reachability {
  status: ReachabilityStatus;
  error: string | null;
}

const DEBOUNCE_MS = 300;
const PROBE_TIMEOUT_MS = 8000;

export function useServerReachability(url: string, secret: string): Reachability {
  const { t, language } = useI18n();
  const normalized = normalizeServerUrl(url);
  const [state, setState] = useState<Reachability>({ status: "idle", error: null });
  const firstRun = useRef(true);

  useEffect(() => {
    const immediate = firstRun.current;
    firstRun.current = false;
    if (normalized === "") {
      setState({ status: "idle", error: null });
      return;
    }
    let cancelled = false;
    setState({ status: "checking", error: null });
    const controller = new AbortController();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const debounce = setTimeout(
      () => {
        timeout = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
        probeServerReachable(
          { id: "", name: "", url: normalized, secret },
          language,
          controller.signal,
        )
          .then(() => {
            if (!cancelled) {
              setState({ status: "online", error: null });
            }
          })
          .catch((probeError: unknown) => {
            if (cancelled) {
              return;
            }
            const message = controller.signal.aborted
              ? t("Connection timed out after {seconds} seconds", {
                  seconds: PROBE_TIMEOUT_MS / 1000,
                })
              : probeError instanceof Error
                ? probeError.message
                : String(probeError);
            setState({ status: "offline", error: message });
          })
          .finally(() => clearTimeout(timeout));
      },
      immediate ? 0 : DEBOUNCE_MS,
    );

    return () => {
      cancelled = true;
      clearTimeout(debounce);
      clearTimeout(timeout);
      controller.abort();
    };
  }, [normalized, secret, language, t]);

  return state;
}

export interface ReachabilityIndicatorProps {
  reachability: Reachability;
  url: string;
  className?: string;
}

export function ReachabilityIndicator({
  reachability,
  url,
  className,
}: ReachabilityIndicatorProps) {
  const { t } = useI18n();
  const { status, error } = reachability;
  const detail = useDiagnosedConnectError(error, normalizeServerUrl(url));

  if (status === "idle") {
    return null;
  }

  return (
    <div
      className={cn(
        "flex items-start gap-2 rounded-2xl border px-3 py-2 text-xs leading-relaxed",
        status === "checking" && "border-border bg-muted/50 text-muted-foreground",
        status === "online" &&
          "border-status-good/25 bg-status-good/10 text-status-good",
        status === "offline" &&
          "border-destructive/25 bg-destructive/10 text-destructive",
        className,
      )}
    >
      {status === "checking" ? (
        <Loader2 className="mt-0.5 size-3.5 shrink-0 animate-spin" />
      ) : status === "online" ? (
        <CheckCircle2 className="mt-0.5 size-3.5 shrink-0" />
      ) : (
        <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
      )}
      <span className="min-w-0 break-words">
        {status === "checking"
          ? t("Checking...")
          : status === "online"
            ? t("Available")
            : (detail ?? t("Unavailable"))}
      </span>
    </div>
  );
}
