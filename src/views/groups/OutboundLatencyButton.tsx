import { Loader2, Zap } from "lucide-react";

import type { DelayTone } from "@/api/format";
import { useI18n } from "@/app/i18n";
import { cn } from "@/lib/utils";
import type { ItemDelayDisplay } from "./groupUrlTest";

function delayToneTextClass(tone: DelayTone): string {
  switch (tone) {
    case "good":
      return "text-status-good";
    case "medium":
      return "text-status-medium";
    case "bad":
      return "text-status-bad";
    case "neutral":
      return "text-muted-foreground";
  }
}

export interface OutboundLatencyButtonProps {
  tag: string;
  delayInfo: ItemDelayDisplay | null;
  testing: boolean;
  groupTesting: boolean;
  failed: boolean;
  urlTestDisabled: boolean;
  isMobile: boolean;
  tabIndex?: number;
  preventFocusOnPress?: boolean;
  onTest: () => void;
}

export function OutboundLatencyButton({
  tag,
  delayInfo,
  testing,
  groupTesting,
  failed,
  urlTestDisabled,
  isMobile,
  tabIndex,
  preventFocusOnPress = false,
  onTest,
}: OutboundLatencyButtonProps) {
  const { t } = useI18n();
  const disabled = testing || urlTestDisabled;
  const isFailedState = !testing && delayInfo === null && failed;
  const isUntested = !testing && delayInfo === null && !failed && !groupTesting;
  const title = isFailedState ? t("Test failed") : t("Latency test");
  const ariaLabel =
    delayInfo !== null
      ? `${t("Latency test")}: ${tag} (${delayInfo.label})`
      : isFailedState
        ? `${t("Latency test")}: ${tag} (${t("Test failed")})`
        : `${t("Latency test")}: ${tag}`;

  return (
    <span
      data-slot="outbound-delay-wrap"
      onPointerDown={(event) => {
        event.stopPropagation();
      }}
      onMouseDown={
        preventFocusOnPress
          ? (event) => {
              event.preventDefault();
            }
          : undefined
      }
      onClick={(event) => {
        event.stopPropagation();
      }}
      className="relative z-10 inline-flex shrink-0"
    >
      <button
        type="button"
        data-slot="outbound-delay-btn"
        tabIndex={tabIndex}
        disabled={disabled}
        aria-busy={testing || undefined}
        title={title}
        aria-label={ariaLabel}
        onClick={(event) => {
          event.stopPropagation();
          if (!disabled) {
            onTest();
          }
        }}
        className={cn(
          "inline-flex shrink-0 cursor-pointer items-center justify-center rounded-full px-2 text-xs leading-4 font-normal transition-colors outline-none enabled:hover:bg-foreground/10 focus-visible:ring-2 focus-visible:ring-ring/40 disabled:cursor-default dark:enabled:hover:bg-foreground/12",
          isMobile ? "h-7 min-w-8" : "h-6.5",
          urlTestDisabled && !testing && "opacity-50",
          !testing && delayInfo !== null && delayToneTextClass(delayInfo.tone),
          isFailedState && "text-status-bad",
          isUntested && "text-muted-foreground/70 enabled:hover:text-foreground",
        )}
      >
        {testing ? (
          <Loader2 className="size-3.5 animate-spin text-muted-foreground" aria-hidden="true" />
        ) : delayInfo !== null ? (
          <span
            className={cn("tabular-mono", groupTesting && "animate-pulse opacity-60")}
            dir="ltr"
          >
            {delayInfo.label}
          </span>
        ) : failed ? (
          <span className={cn(groupTesting && "animate-pulse opacity-60")}>{t("Offline")}</span>
        ) : groupTesting ? (
          <span className="tabular-mono animate-pulse text-muted-foreground/70" aria-hidden="true">
            ···
          </span>
        ) : (
          <Zap className="size-3.5" aria-hidden="true" />
        )}
      </button>
    </span>
  );
}
