import {
  DetailDialog,
  DetailStatusBadge,
  useRetainedValue,
  type DetailStatusTone,
} from "@/components/shared/DetailDialog";
import type {
  OpenConnectEndpointStatus,
  OpenVPNEndpointStatus,
} from "@/gen/daemon/started_service_pb";
import { OpenConnectDetailBody } from "./OpenConnectDetail";
import { OpenVPNDetailBody } from "./OpenVPNDetail";

export const TUNNEL_STATE_TONES: Record<string, DetailStatusTone> = {
  connecting: "medium",
  "auth-pending": "bad",
  connected: "good",
  error: "bad",
};

export type TunnelEndpointSelection =
  | { kind: "openconnect"; endpoint: OpenConnectEndpointStatus; title: string }
  | { kind: "openvpn"; endpoint: OpenVPNEndpointStatus; title: string };

export function tunnelEndpointTitle(
  protocol: "OpenConnect" | "OpenVPN",
  tag: string,
  count: number,
): string {
  return count > 1 && tag !== "" ? `${protocol}: ${tag}` : protocol;
}

export function TunnelEndpointDetailDialog({
  selection,
  onClose,
}: {
  selection: TunnelEndpointSelection | null;
  onClose: () => void;
}) {
  const displaySelection = useRetainedValue(selection);
  const badge =
    displaySelection && displaySelection.endpoint.stateText !== "" ? (
      <DetailStatusBadge tone={TUNNEL_STATE_TONES[displaySelection.endpoint.state] ?? "neutral"}>
        {displaySelection.endpoint.stateText}
      </DetailStatusBadge>
    ) : undefined;

  return (
    <DetailDialog
      open={selection !== null}
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
      title={displaySelection?.title ?? ""}
      badge={badge}
    >
      {displaySelection?.kind === "openconnect" ? (
        <OpenConnectDetailBody
          key={`openconnect:${displaySelection.endpoint.endpointTag}`}
          active={selection !== null}
          endpoint={displaySelection.endpoint}
        />
      ) : displaySelection?.kind === "openvpn" ? (
        <OpenVPNDetailBody
          key={`openvpn:${displaySelection.endpoint.endpointTag}`}
          active={selection !== null}
          endpoint={displaySelection.endpoint}
        />
      ) : null}
    </DetailDialog>
  );
}
