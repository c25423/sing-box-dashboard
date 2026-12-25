import { useLayoutEffect, useRef, useState } from "react";
import {
  Activity,
  ArrowDown,
  ArrowUp,
  Cable,
  ChevronRight,
  GripVertical,
  LayoutDashboard,
  Route,
  SlidersHorizontal,
  type LucideIcon,
} from "lucide-react";

import type { StatusData } from "@/api/daemon";
import { formatBytes, formatMemoryBytes } from "@/api/format";
import { useStream } from "@/api/stream";
import { navigate, useApi } from "@/app/context";
import {
  DASHBOARD_CARDS,
  groupCardRows,
  isDashboardCardId,
  loadDashboardCardsConfig,
  moveCard,
  orderedEnabledCards,
  resetDashboardCardsConfig,
  saveDashboardCardsConfig,
  toggleCard,
  type DashboardCardIcon,
  type DashboardCardsConfig,
} from "@/app/dashboardCards";
import { showError } from "@/app/errorStore";
import { usePendingValue } from "@/app/hooks";
import { useI18n } from "@/app/i18n";
import { PageLayout } from "@/components/layout/PageLayout";
import { EmptyState } from "@/components/shared/EmptyState";
import { Sparkline } from "@/components/shared/Sparkline";
import { StreamBanner } from "@/components/shared/StreamBanner";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ServiceStatus_Type } from "@/gen/daemon/started_service_pb";
import { cn } from "@/lib/utils";

export const OVERVIEW_GRID_CLASS =
  "grid grid-cols-1 gap-(--page-gap) @[38rem]/overview:grid-cols-2";
export const OVERVIEW_WIDE_CARD_CLASS = "@[38rem]/overview:col-span-2";

export interface OverviewCardsGridProps {
  config: DashboardCardsConfig;
  statusData: StatusData;
  modeList: string[];
  currentMode: string;
  onModeChange: (mode: string) => void;
}

const CARD_ICONS: Record<DashboardCardIcon, LucideIcon> = {
  upload: ArrowUp,
  download: ArrowDown,
  activity: Activity,
  cable: Cable,
  route: Route,
};

export function OverviewView() {
  const api = useApi();
  const { t } = useI18n();
  const serviceStatus = useStream(api.serviceStatus);
  const [cardsConfig, setCardsConfig] = useState<DashboardCardsConfig>(() =>
    loadDashboardCardsConfig(),
  );
  const [managing, setManaging] = useState(false);

  const statusType = serviceStatus.data.status?.status;
  const started = statusType === ServiceStatus_Type.STARTED;
  if (!started && managing) {
    setManaging(false);
  }

  let stateLabel: string | null = null;
  if (serviceStatus.phase === "active" && !started) {
    switch (statusType) {
      case ServiceStatus_Type.STARTING:
        stateLabel = t("Service starting...");
        break;
      case ServiceStatus_Type.STOPPING:
        stateLabel = t("Service stopping...");
        break;
      case ServiceStatus_Type.FATAL:
        stateLabel = t("Service failed to start");
        break;
      default:
        stateLabel = t("Service not started");
        break;
    }
  }

  return (
    <PageLayout
      title={t("Overview")}
      actions={
        started ? (
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label={t("Dashboard Items")}
            title={t("Dashboard Items")}
            onClick={() => setManaging(true)}
          >
            <SlidersHorizontal className="size-4" />
          </Button>
        ) : undefined
      }
      bodyClassName="gap-(--page-gap)"
    >
      {started ? (
        <OverviewCards config={cardsConfig} />
      ) : stateLabel !== null ? (
        <div className="rounded-3xl border border-border bg-card">
          <EmptyState icon={LayoutDashboard} title={stateLabel} />
        </div>
      ) : null}

      <CardManagementModal
        open={started && managing}
        config={cardsConfig}
        onChange={(next) => {
          saveDashboardCardsConfig(next);
          setCardsConfig(() => next);
        }}
        onClose={() => setManaging(false)}
      />
    </PageLayout>
  );
}

function MetricRow({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="flex items-center justify-between gap-3 py-1.5 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="tabular-mono font-semibold text-foreground" dir="ltr">
        {value}
      </span>
    </div>
  );
}

function CardTitleLabel({
  icon: IconComp,
  title,
}: {
  icon: LucideIcon;
  title: string;
}) {
  return (
    <CardTitle className="flex items-center gap-2">
      <IconComp className="size-4 shrink-0 text-primary" aria-hidden="true" />
      <span className="truncate">{title}</span>
    </CardTitle>
  );
}

export function OverviewCardsGrid({
  config,
  statusData,
  modeList,
  currentMode,
  onModeChange,
}: OverviewCardsGridProps) {
  const { t } = useI18n();
  const current = statusData.current;
  const trafficAvailable = current?.trafficAvailable ?? false;

  const isCardVisible = (card: string) => {
    if (card === "clashMode") {
      return modeList.length > 1;
    }
    return isDashboardCardId(card);
  };

  const renderCard = (card: string, wide: boolean) => {
    switch (card) {
      case "uploadTraffic":
        return (
          <Card key={card} size="sm" className={cn(wide && OVERVIEW_WIDE_CARD_CLASS)}>
            <CardHeader>
              <CardTitleLabel icon={ArrowUp} title={t("Upload")} />
            </CardHeader>
            <CardContent className="space-y-2">
              <div className="flex items-baseline justify-between gap-2">
                <span
                  className="tabular-mono text-[28px] leading-9 font-semibold tracking-[-0.025em]"
                  dir="ltr"
                >
                  {trafficAvailable ? `${formatBytes(Number(current?.uplink ?? 0))}/s` : "..."}
                </span>
                <span className="tabular-mono text-xs text-muted-foreground" dir="ltr">
                  {trafficAvailable ? formatBytes(Number(current?.uplinkTotal ?? 0)) : "..."}
                </span>
              </div>
              <Sparkline data={statusData.uplinkHistory} />
            </CardContent>
          </Card>
        );

      case "downloadTraffic":
        return (
          <Card key={card} size="sm" className={cn(wide && OVERVIEW_WIDE_CARD_CLASS)}>
            <CardHeader>
              <CardTitleLabel icon={ArrowDown} title={t("Download")} />
            </CardHeader>
            <CardContent className="space-y-2">
              <div className="flex items-baseline justify-between gap-2">
                <span
                  className="tabular-mono text-[28px] leading-9 font-semibold tracking-[-0.025em]"
                  dir="ltr"
                >
                  {trafficAvailable ? `${formatBytes(Number(current?.downlink ?? 0))}/s` : "..."}
                </span>
                <span className="tabular-mono text-xs text-muted-foreground" dir="ltr">
                  {trafficAvailable ? formatBytes(Number(current?.downlinkTotal ?? 0)) : "..."}
                </span>
              </div>
              <Sparkline data={statusData.downlinkHistory} />
            </CardContent>
          </Card>
        );

      case "status":
        return (
          <Card key={card} size="sm" className={cn(wide && OVERVIEW_WIDE_CARD_CLASS)}>
            <CardHeader>
              <CardTitleLabel icon={Activity} title={t("Status")} />
            </CardHeader>
            <CardContent className="divide-y divide-border/50">
              <MetricRow
                label={t("Memory")}
                value={current ? formatMemoryBytes(current.memory) : "..."}
              />
              <MetricRow
                label={t("Goroutines")}
                value={current ? current.goroutines : "..."}
              />
            </CardContent>
          </Card>
        );

      case "connections":
        return (
          <a
            key={card}
            href="#/connections"
            onClick={(event) => {
              event.preventDefault();
              navigate("connections");
            }}
            className={cn(
              "group block min-w-0 rounded-3xl outline-none focus-visible:ring-3 focus-visible:ring-ring/30",
              wide && OVERVIEW_WIDE_CARD_CLASS,
            )}
          >
            <Card
              size="sm"
              className="h-full transition-colors group-hover:ring-foreground/20 group-hover:bg-accent/25"
            >
              <CardHeader>
                <CardTitleLabel icon={Cable} title={t("Connections")} />
                <CardAction>
                  <ChevronRight
                    className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5 rtl:rotate-180 rtl:group-hover:-translate-x-0.5"
                    aria-hidden="true"
                  />
                </CardAction>
              </CardHeader>
              <CardContent className="divide-y divide-border/50">
                <MetricRow
                  label={t("Inbound")}
                  value={current ? current.connectionsIn : "..."}
                />
                <MetricRow
                  label={t("Outbound")}
                  value={current ? current.connectionsOut : "..."}
                />
              </CardContent>
            </Card>
          </a>
        );

      case "clashMode":
        if (modeList.length <= 1) {
          return null;
        }
        return (
          <Card key={card} size="sm" className={OVERVIEW_WIDE_CARD_CLASS}>
            <CardHeader>
              <CardTitleLabel icon={Route} title={t("Clash Mode")} />
            </CardHeader>
            <CardContent>
              <ClashModeSelector
                modes={modeList}
                value={currentMode}
                label={t("Clash Mode")}
                onChange={onModeChange}
              />
            </CardContent>
          </Card>
        );

      default:
        return null;
    }
  };

  const visibleCards = orderedEnabledCards(config).filter(isCardVisible);
  const wideCards = new Set(
    groupCardRows(visibleCards)
      .filter((row) => row.length === 1)
      .flat(),
  );

  return (
    <div className="@container/overview w-full">
      <div className={OVERVIEW_GRID_CLASS}>
        {visibleCards.map((card) => renderCard(card, wideCards.has(card)))}
      </div>
    </div>
  );
}

function OverviewCards({ config }: { config: DashboardCardsConfig }) {
  const api = useApi();
  const status = useStream(api.status);
  const clashMode = useStream(api.clashMode);
  const [currentMode, setPendingMode] = usePendingValue(clashMode.data.currentMode);

  return (
    <>
      <StreamBanner snapshot={status} />
      <OverviewCardsGrid
        config={config}
        statusData={status.data}
        modeList={clashMode.data.modeList}
        currentMode={currentMode}
        onModeChange={(mode) => {
          setPendingMode(mode);
          api.setClashMode(mode).catch((error: unknown) => {
            setPendingMode(null);
            showError(error);
          });
        }}
      />
    </>
  );
}

function encodeClashModeValue(mode: string): string {
  return `mode:${mode}`;
}

function decodeClashModeValue(value: string): string {
  return value.startsWith("mode:") ? value.slice(5) : value;
}

function ClashModeSelector({
  modes,
  value,
  label,
  onChange,
}: {
  modes: string[];
  value: string;
  label: string;
  onChange: (mode: string) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const [fits, setFits] = useState(true);

  useLayoutEffect(() => {
    const update = () => {
      const container = containerRef.current;
      const measure = measureRef.current;
      if (!container || !measure || container.clientWidth === 0) {
        return;
      }
      setFits(Math.ceil(measure.getBoundingClientRect().width) <= container.clientWidth);
    };

    update();

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver === "function" && containerRef.current) {
      observer = new ResizeObserver(update);
      observer.observe(containerRef.current);
    }

    let cancelled = false;
    void document.fonts?.ready.then(() => {
      if (!cancelled) {
        update();
      }
    });

    return () => {
      cancelled = true;
      observer?.disconnect();
    };
  }, [modes]);

  const encodedValue = modes.includes(value) ? encodeClashModeValue(value) : null;

  return (
    <div ref={containerRef} className="relative min-w-0">
      <div
        aria-hidden="true"
        className="pointer-events-none invisible absolute inset-0 overflow-hidden"
      >
        <div ref={measureRef} className="inline-flex w-max items-center p-1">
          {modes.map((mode) => (
            <span
              key={mode}
              className="inline-flex min-w-20 items-center justify-center border border-transparent px-3 py-1 text-sm font-semibold whitespace-nowrap"
            >
              {mode}
            </span>
          ))}
        </div>
      </div>

      {fits ? (
        <Tabs value={value} onValueChange={onChange}>
          <TabsList aria-label={label} className="w-full @[38rem]/overview:w-fit">
            {modes.map((mode) => (
              <TabsTrigger key={mode} value={mode} className="min-w-20">
                {mode}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      ) : (
        <Select
          width="full"
          value={encodedValue}
          onValueChange={(next) => onChange(decodeClashModeValue(next))}
        >
          <SelectTrigger aria-label={label} title={value || undefined}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {modes.map((mode) => (
                <SelectItem key={mode} value={encodeClashModeValue(mode)} title={mode}>
                  <bdi className="block truncate">{mode}</bdi>
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      )}
    </div>
  );
}

function CardManagementModal(props: {
  open: boolean;
  config: DashboardCardsConfig;
  onChange: (config: DashboardCardsConfig) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const enabledCards = new Set(props.config.enabled);

  const moveDrag = (event: React.PointerEvent<HTMLElement>) => {
    if (dragIndex === null || !listRef.current) {
      return;
    }
    const rows = Array.from(listRef.current.children) as HTMLElement[];
    const target = rows.findIndex((row) => {
      const rect = row.getBoundingClientRect();
      return event.clientY >= rect.top && event.clientY < rect.bottom;
    });
    if (target >= 0 && target !== dragIndex) {
      props.onChange(moveCard(props.config, dragIndex, target));
      setDragIndex(target);
    }
  };

  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => {
        if (!open) {
          setDragIndex(null);
          props.onClose();
        }
      }}
    >
      <DialogContent className="flex max-h-[min(85dvh,100%)] flex-col gap-5 overflow-hidden p-5 sm:gap-6 sm:p-6">
        <DialogHeader className="min-h-6 shrink-0 justify-center sm:min-h-0">
          <DialogTitle>{t("Dashboard Items")}</DialogTitle>
          <DialogDescription className="sr-only">{t("Dashboard Items")}</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain">
          <div ref={listRef} className="space-y-1.5">
            {props.config.order.map((card, index) => {
              if (!isDashboardCardId(card)) {
                return null;
              }
              const entry = DASHBOARD_CARDS[card];
              const IconComp = CARD_ICONS[entry.icon];
              const enabled = enabledCards.has(card);
              const total = props.config.order.length;

              return (
                <div
                  key={card}
                  className={cn(
                    "flex items-center gap-2 rounded-2xl border border-border/60 bg-background/70 px-2.5 py-2 transition-colors",
                    dragIndex === index && "border-primary/50 bg-accent",
                  )}
                >
                  <button
                    type="button"
                    aria-hidden="true"
                    tabIndex={-1}
                    onPointerDown={(event) => {
                      event.preventDefault();
                      event.currentTarget.setPointerCapture(event.pointerId);
                      setDragIndex(index);
                    }}
                    onPointerMove={moveDrag}
                    onPointerUp={() => setDragIndex(null)}
                    onPointerCancel={() => setDragIndex(null)}
                    className="flex size-7 shrink-0 cursor-grab touch-none items-center justify-center rounded-lg text-muted-foreground hover:text-foreground active:cursor-grabbing"
                  >
                    <GripVertical className="size-4" />
                  </button>

                  <IconComp className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate text-sm font-normal text-foreground">
                    {t(entry.title)}
                  </span>

                  <div className="flex shrink-0 items-center gap-0.5">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      disabled={index === 0}
                      aria-label={t("Move up")}
                      title={t("Move up")}
                      onClick={() => props.onChange(moveCard(props.config, index, index - 1))}
                    >
                      <ArrowUp className="size-3.5" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      disabled={index >= total - 1}
                      aria-label={t("Move down")}
                      title={t("Move down")}
                      onClick={() => props.onChange(moveCard(props.config, index, index + 1))}
                    >
                      <ArrowDown className="size-3.5" />
                    </Button>
                  </div>

                  <Switch
                    checked={enabled}
                    aria-label={t(entry.title)}
                    onCheckedChange={() => props.onChange(toggleCard(props.config, card))}
                  />
                </div>
              );
            })}
          </div>
        </div>
        <DialogFooter className="shrink-0">
          <Button
            type="button"
            variant="destructive"
            onClick={() => props.onChange(resetDashboardCardsConfig())}
          >
            {t("Reset")}
          </Button>
          <Button type="button" variant="outline" onClick={props.onClose}>
            {t("Done")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
