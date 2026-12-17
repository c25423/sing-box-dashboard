import type { TailscaleEndpointStatus, TailscalePeer } from "../gen/daemon/started_service_pb";

export function allPeers(endpoint: TailscaleEndpointStatus | undefined): TailscalePeer[] {
  return endpoint?.userGroups.flatMap((group) => group.peers) ?? [];
}

export function peerDisplayName(peer: TailscalePeer | undefined): string {
  if (!peer) {
    return "";
  }
  if (peer.dnsName !== "") {
    return peer.dnsName.split(".")[0];
  }
  return peer.hostName;
}
