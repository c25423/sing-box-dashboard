import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Check, ChevronRight, Loader2, Plus, Unplug, Usb } from "lucide-react";

import { useStream } from "@/api/stream";
import { useApi, useNavigationGuard } from "@/app/context";
import { showError } from "@/app/errorStore";
import { useI18n, type MessageKey, type Translate } from "@/app/i18n";
import {
  DetailDialog,
  DetailFieldSection,
  DetailStatusBadge,
  useRetainedValue,
  useScopedDetailKey,
  type DetailField,
} from "@/components/shared/DetailDialog";
import { EmptyState } from "@/components/shared/EmptyState";
import { StreamStates } from "@/components/shared/StreamBanner";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  USBBackend,
  USBDeviceState,
  type USBDeviceDescriptor,
  type USBIPServerStatus,
} from "@/gen/daemon/started_service_pb";
import { bcdToVersion, usbClassTriplet, usbSpeedLabel } from "@/lib/usbInfo";
import {
  useUsbipProvider,
  type PermittedDevice,
  type ProvidedDevice,
  type ProvidedDeviceState,
  type UsbipProvider,
} from "@/lib/usbipProvider";
import { formatVidPid } from "@/lib/webusb";
import { cn } from "@/lib/utils";
import {
  StatusDot,
  ToneBadge,
  ToolListSurface,
  ToolSection,
  ToolsPageHeader,
  type SemanticTone,
} from "./ToolsView";

export function UsbipView(props: { tag: string }) {
  const api = useApi();
  const { t } = useI18n();
  const usbip = useStream(api.usbip);
  const provider = useUsbipProvider(api, props.tag);
  const [pendingLeave, setPendingLeave] = useState<(() => void) | null>(null);
  const [detailKey, setDetailKey] = useScopedDetailKey(props.tag);

  const sharing =
    provider.devices.some((device) => device.state !== "error") || provider.reconnectPending;

  useNavigationGuard(sharing, (proceed) => setPendingLeave(() => proceed));

  useEffect(() => {
    setPendingLeave(null);
  }, [api, props.tag]);

  const server = usbip.data.servers.find((entry) => entry.serverTag === props.tag);
  const title =
    usbip.data.servers.length > 1 && props.tag
      ? t("USB/IP: {tag}", { tag: props.tag })
      : t("USB/IP");

  const rows = useMemo(
    () =>
      server
        ? mergeDeviceRows(server, provider.devices, provider.detachedBusIds, provider.detach, t)
        : [],
    [server, provider.devices, provider.detachedBusIds, provider.detach, t],
  );
  const selected =
    detailKey !== null
      ? (rows.find((row) => row.key === detailKey && row.descriptor) ?? null)
      : null;

  useEffect(() => {
    if (detailKey !== null && selected === null) {
      setDetailKey(null);
    }
  }, [detailKey, selected, setDetailKey]);

  const displayRow = useRetainedValue(selected);

  return (
    <div className="flex w-full flex-col gap-6">
      <ToolsPageHeader
        title={title}
        actions={server && provider.available ? <AddDeviceMenu provider={provider} /> : undefined}
      />

      <StreamStates
        snapshot={usbip}
        loaded={usbip.data.loaded}
        empty={!server}
        emptyIcon={Usb}
        emptyMessage={t("No usbip-server found")}
      />

      {server && (
        <div className="flex flex-col gap-6">
          <DevicesSection provider={provider} rows={rows} onOpen={setDetailKey} />
        </div>
      )}

      <DetailDialog
        open={selected !== null}
        onOpenChange={(open) => {
          if (!open) {
            setDetailKey(null);
          }
        }}
        title={displayRow?.name ?? ""}
        badge={
          displayRow?.state ? (
            <DetailStatusBadge tone={displayRow.state.tone}>
              {displayRow.state.label}
            </DetailStatusBadge>
          ) : undefined
        }
        footer={
          displayRow?.onDetach ? (
            <Button
              type="button"
              variant="destructive"
              className="w-full"
              disabled={!selected?.onDetach}
              onClick={() => {
                if (!selected?.onDetach) {
                  return;
                }
                selected.onDetach();
                setDetailKey(null);
              }}
            >
              <Unplug className="size-4" />
              <span>{t("Detach")}</span>
            </Button>
          ) : undefined
        }
      >
        {displayRow ? <UsbDeviceDetailBody row={displayRow} /> : null}
      </DetailDialog>

      <AlertDialog
        open={pendingLeave !== null}
        onOpenChange={(open) => {
          if (!open) {
            setPendingLeave(null);
          }
        }}
      >
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>{t("Stop sharing devices?")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("Leaving this screen stops sharing the USB devices you're providing.")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                const proceed = pendingLeave;
                setPendingLeave(null);
                proceed?.();
              }}
            >
              {t("Leave")}
            </AlertDialogAction>
            <AlertDialogCancel>{t("Cancel")}</AlertDialogCancel>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

interface DeviceRow {
  key: string;
  name: string;
  vidPid?: string;
  busId?: string;
  backend?: string;
  state?: { label: string; tone: SemanticTone };
  error?: string;
  descriptor?: USBDeviceDescriptor;
  onDetach?: () => void;
}

const PROVIDED_STATE: Record<ProvidedDeviceState, { tone: SemanticTone; key: MessageKey }> = {
  attaching: { tone: "medium", key: "Attaching..." },
  ready: { tone: "good", key: "Ready" },
  error: { tone: "bad", key: "Error" },
};

const SERVER_STATE: Partial<Record<USBDeviceState, { tone: SemanticTone; key: MessageKey }>> = {
  [USBDeviceState.USB_DEVICE_STATE_IDLE]: { tone: "good", key: "Idle" },
  [USBDeviceState.USB_DEVICE_STATE_ATTACHED]: { tone: "medium", key: "Attached" },
  [USBDeviceState.USB_DEVICE_STATE_UNAVAILABLE]: { tone: "bad", key: "Unavailable" },
};

const BACKEND_LABEL: Partial<Record<USBBackend, string>> = {
  [USBBackend.USB_BACKEND_LINUX_SYSFS]: "linux-sysfs",
  [USBBackend.USB_BACKEND_DYNAMIC]: "dynamic",
  [USBBackend.USB_BACKEND_DARWIN_IOKIT]: "darwin-iokit",
  [USBBackend.USB_BACKEND_WINDOWS_VBOXUSB]: "windows-vboxusb",
};

function mergeDeviceRows(
  server: USBIPServerStatus,
  providedDevices: ProvidedDevice[],
  detachedBusIdList: string[],
  detach: (deviceId: string) => void,
  t: Translate,
): DeviceRow[] {
  const providedByBusId = new Map<string, ProvidedDevice>();
  for (const device of providedDevices) {
    if (device.state === "ready" && device.busId) {
      providedByBusId.set(device.busId, device);
    }
  }
  const matched = new Set<string>();
  const detachedBusIds = new Set(detachedBusIdList);

  const rows: DeviceRow[] = [];
  for (const device of server.devices) {
    const descriptor = device.descriptor;
    const provided = device.busId ? providedByBusId.get(device.busId) : undefined;
    if (!provided && detachedBusIds.has(device.busId)) {
      continue;
    }
    if (provided) {
      matched.add(provided.deviceId);
    }
    const state = SERVER_STATE[device.state];
    rows.push({
      key: device.stableId || device.busId,
      name:
        descriptor?.product ||
        (descriptor ? formatVidPid(descriptor.vendorId, descriptor.productId) : device.busId),
      vidPid: descriptor ? formatVidPid(descriptor.vendorId, descriptor.productId) : undefined,
      busId: device.busId,
      backend: BACKEND_LABEL[device.backend],
      state: state && { label: t(state.key), tone: state.tone },
      descriptor,
      onDetach: provided ? () => detach(provided.deviceId) : undefined,
    });
  }

  for (const device of providedDevices) {
    if (matched.has(device.deviceId)) {
      continue;
    }
    rows.push({
      key: `provided-${device.deviceId}`,
      name: device.label,
      vidPid: formatVidPid(device.vendorId, device.productId),
      busId: device.state === "ready" ? device.busId : undefined,
      state: {
        label: t(PROVIDED_STATE[device.state].key),
        tone: PROVIDED_STATE[device.state].tone,
      },
      error: device.state === "error" ? device.error : undefined,
      onDetach: () => detach(device.deviceId),
    });
  }

  return rows;
}

function DevicesSection({
  provider,
  rows,
  onOpen,
}: {
  provider: UsbipProvider;
  rows: DeviceRow[];
  onOpen: (key: string) => void;
}) {
  const { t } = useI18n();

  return (
    <ToolSection title={t("Devices")}>
      {provider.endError && (
        <Alert variant="destructive">
          <AlertTriangle className="size-4" />
          <AlertDescription className="break-words text-destructive">
            {provider.endError}
          </AlertDescription>
        </Alert>
      )}

      {rows.length === 0 ? (
        <ToolListSurface>
          <EmptyState icon={Usb} className="py-10">
            {provider.available
              ? t("Pick a USB device to share it through this usbip-server.")
              : t("No devices shared yet.")}
          </EmptyState>
        </ToolListSurface>
      ) : (
        <ToolListSurface>
          {rows.map((row) => (
            <DeviceItem key={row.key} row={row} onOpen={onOpen} />
          ))}
        </ToolListSurface>
      )}

      {!provider.available && (
        <p className="px-1 text-xs leading-relaxed text-muted-foreground">
          {provider.reason === "insecure"
            ? t(
                "WebUSB requires a secure context. Open the dashboard via localhost or over HTTPS.",
              )
            : t(
                "To provide devices, use a Chromium-based browser with the sing-box dashboard, or the sing-box graphical client on macOS or Android.",
              )}
        </p>
      )}
    </ToolSection>
  );
}

function AddDeviceMenu({ provider }: { provider: UsbipProvider }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [permitted, setPermitted] = useState<PermittedDevice[] | null>(null);
  const fetchIdRef = useRef(0);

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    const id = ++fetchIdRef.current;
    if (!next) {
      return;
    }
    setPermitted(null);
    void provider.listPermitted().then(
      (devices) => {
        if (fetchIdRef.current === id) {
          setPermitted(devices);
        }
      },
      () => {
        if (fetchIdRef.current === id) {
          setPermitted([]);
        }
      },
    );
  };

  return (
    <DropdownMenu open={open} onOpenChange={handleOpenChange}>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="outline"
            size="icon"
            title={t("Connect USB device")}
            aria-label={t("Connect USB device")}
          />
        }
      >
        <Plus className="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-68">
        {permitted === null ? (
          <div className="flex items-center justify-center py-4">
            <Loader2 className="size-4 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <>
            {permitted.length > 0 && (
              <>
                <DropdownMenuGroup>
                  <DropdownMenuLabel>{t("Authorized devices")}</DropdownMenuLabel>
                  {permitted.map((entry) => (
                    <DropdownMenuItem
                      key={entry.key}
                      disabled={entry.attached}
                      onClick={() => {
                        void provider.attachPermitted(entry.device).catch(showError);
                      }}
                    >
                      <span className="flex size-4 shrink-0 items-center justify-center">
                        {entry.attached && <Check className="size-3.5" />}
                      </span>
                      <bdi className="block min-w-0 flex-1 truncate">
                        {entry.label}
                      </bdi>
                      <span dir="ltr" className="shrink-0 text-xs text-muted-foreground tabular-mono">
                        {entry.vidPid}
                      </span>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuGroup>
                <DropdownMenuSeparator />
              </>
            )}
            <DropdownMenuItem
              onClick={() => {
                void provider.connectNew().catch(showError);
              }}
            >
              <Plus className="size-4" />
              <span>{t("Other device…")}</span>
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function DeviceItem({ row, onOpen }: { row: DeviceRow; onOpen: (key: string) => void }) {
  const { t } = useI18n();
  const subtitleParts = [row.vidPid, row.busId].filter((value): value is string => Boolean(value));

  const body = (
    <>
      <StatusDot tone={row.state?.tone} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="truncate text-sm font-semibold text-foreground">{row.name}</span>
          {row.state && <ToneBadge tone={row.state.tone}>{row.state.label}</ToneBadge>}
        </div>
        {subtitleParts.length > 0 && (
          <div dir="ltr" className="mt-0.5 truncate text-xs text-muted-foreground tabular-mono">
            {subtitleParts.join(" · ")}
          </div>
        )}
        {row.error && <div className="mt-1 text-xs break-words text-destructive">{row.error}</div>}
      </div>
      {row.descriptor && !row.onDetach && (
        <ChevronRight className="size-4 shrink-0 text-muted-foreground/70 rtl:rotate-180" />
      )}
    </>
  );

  return (
    <div className={cn("flex items-center gap-1", row.onDetach && "pe-2")}>
      {row.descriptor ? (
        <button
          type="button"
          onClick={() => onOpen(row.key)}
          className="flex min-w-0 flex-1 items-center gap-3 px-4 py-3 text-start transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none"
        >
          {body}
        </button>
      ) : (
        <div className="flex min-w-0 flex-1 items-center gap-3 px-4 py-3 text-start">{body}</div>
      )}
      {row.onDetach && (
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          className="shrink-0 text-destructive hover:bg-destructive/10 hover:text-destructive"
          title={t("Detach")}
          aria-label={t("Detach")}
          onClick={row.onDetach}
        >
          <Unplug className="size-4" />
        </Button>
      )}
    </div>
  );
}

function UsbDeviceDetailBody({ row }: { row: DeviceRow }) {
  const { t } = useI18n();
  const descriptor = row.descriptor;
  if (!descriptor) {
    return null;
  }
  const speed = usbSpeedLabel(descriptor.speed);
  const interfaceCounts = new Map<string, number>();
  const interfaces = descriptor.interfaces.map((iface, index) => {
    const identity = `${iface.interfaceClass}:${iface.interfaceSubClass}:${iface.interfaceProtocol}`;
    const occurrence = interfaceCounts.get(identity) ?? 0;
    interfaceCounts.set(identity, occurrence + 1);
    return { iface, key: `${identity}:${occurrence}`, number: index + 1 };
  });

  const identityFields: DetailField[] = (
    [
      { id: "product", label: t("Product"), value: descriptor.product, dir: "auto" },
      { id: "vidPid", label: "VID:PID", value: row.vidPid ?? "", copyable: true, dir: "ltr" },
      {
        id: "serial",
        label: t("Serial number"),
        value: descriptor.serial,
        copyable: true,
        dir: "ltr",
      },
      {
        id: "version",
        label: t("Version"),
        value: descriptor.bcdDevice > 0 ? bcdToVersion(descriptor.bcdDevice) : "",
        dir: "ltr",
      },
    ] satisfies DetailField[]
  ).filter((field) => field.value !== "");

  const connectionFields: DetailField[] = (
    [
      { id: "busId", label: t("Bus ID"), value: row.busId ?? "", copyable: true, dir: "ltr" },
      { id: "backend", label: t("Backend"), value: row.backend ?? "", dir: "ltr" },
      { id: "speed", label: t("Speed"), value: speed ?? "", dir: "auto" },
      {
        id: "busDev",
        label: t("Bus / Device"),
        value:
          descriptor.busNum > 0 || descriptor.devNum > 0
            ? `${descriptor.busNum} · ${descriptor.devNum}`
            : "",
        dir: "ltr",
      },
    ] satisfies DetailField[]
  ).filter((field) => field.value !== "");

  const classAndInterfaceFields: DetailField[] = (
    [
      {
        id: "deviceClass",
        label: t("Device class"),
        value:
          descriptor.deviceClass === 0
            ? t("Defined at interface level")
            : usbClassTriplet(
                descriptor.deviceClass,
                descriptor.deviceSubClass,
                descriptor.deviceProtocol,
              ),
        dir: descriptor.deviceClass !== 0 ? "ltr" : "auto",
      },
      {
        id: "configurations",
        label: t("Configurations"),
        value:
          descriptor.numConfigurations > 0
            ? descriptor.configurationValue > 0
              ? t("{n} (active #{active})", {
                  n: descriptor.numConfigurations,
                  active: descriptor.configurationValue,
                })
              : String(descriptor.numConfigurations)
            : "",
        dir: "auto",
      },
      ...interfaces.map(
        ({ iface, key, number }): DetailField => ({
          id: `iface:${key}`,
          label: t("Interface {n}", { n: number }),
          value: usbClassTriplet(
            iface.interfaceClass,
            iface.interfaceSubClass,
            iface.interfaceProtocol,
          ),
          dir: "ltr",
        }),
      ),
    ] satisfies DetailField[]
  ).filter((field) => field.value !== "");

  return (
    <div className="flex flex-col gap-5">
      <DetailFieldSection title={t("Identity")} fields={identityFields} />
      <DetailFieldSection title={t("Connection")} fields={connectionFields} />
      <DetailFieldSection title={t("Class & Interfaces")} fields={classAndInterfaceFields} />
    </div>
  );
}
