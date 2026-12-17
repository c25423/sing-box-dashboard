import { SSH_DEFAULT_TERMINAL_TYPE, SSH_DEFAULT_USERNAME } from "../lib/tailscaleSSH";

export type TopSection = "overview" | "groups" | "connections" | "logs" | "tools" | "settings";

export type Route =
  | { page: "overview" }
  | { page: "groups" }
  | { page: "connections" }
  | { page: "logs" }
  | { page: "tools" }
  | { page: "tools/network-quality" }
  | { page: "tools/stun" }
  | { page: "tools/tailscale"; tag: string }
  | {
      page: "tools/tailscale/ssh";
      tag: string;
      peerID: string;
      username: string;
      terminalType: string;
    }
  | { page: "tools/tailscale/taildrop"; tag: string }
  | { page: "tools/usbip"; tag: string }
  | { page: "tools/openconnect"; tag: string }
  | { page: "tools/openvpn"; tag: string }
  | { page: "settings" }
  | { page: "settings/preferences" }
  | { page: "settings/preferences/terminal" }
  | { page: "settings/preferences/terminal/theme"; scheme: "light" | "dark" }
  | { page: "settings/preferences/terminal/custom"; scheme: "light" | "dark" }
  | { page: "settings/servers" };

export function routeFromHash(locationHash: string): Route {
  const hash = locationHash.replace(/^#\/?/, "");
  const queryIndex = hash.indexOf("?");
  const query = new URLSearchParams(queryIndex >= 0 ? hash.slice(queryIndex + 1) : "");
  const segments = (queryIndex >= 0 ? hash.slice(0, queryIndex) : hash)
    .split("/")
    .map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    });

  switch (segments[0]) {
    case "groups":
      return { page: "groups" };
    case "connections":
      return { page: "connections" };
    case "logs":
      return { page: "logs" };
    case "tools":
      switch (segments[1]) {
        case "network-quality":
          return { page: "tools/network-quality" };
        case "stun":
          return { page: "tools/stun" };
        case "tailscale":
          if (segments[3] === "ssh" && segments[4]) {
            return {
              page: "tools/tailscale/ssh",
              tag: segments[2] ?? "",
              peerID: segments[4],
              username: query.get("username") || SSH_DEFAULT_USERNAME,
              terminalType: query.get("terminalType") || SSH_DEFAULT_TERMINAL_TYPE,
            };
          }
          if (segments[3] === "taildrop") {
            return { page: "tools/tailscale/taildrop", tag: segments[2] ?? "" };
          }
          return { page: "tools/tailscale", tag: segments[2] ?? "" };
        case "usbip":
          return { page: "tools/usbip", tag: segments[2] ?? "" };
        case "openconnect":
          return { page: "tools/openconnect", tag: segments[2] ?? "" };
        case "openvpn":
          return { page: "tools/openvpn", tag: segments[2] ?? "" };
        default:
          return { page: "tools" };
      }
    case "settings":
      switch (segments[1]) {
        case "preferences":
          if (segments[2] === "terminal") {
            if (segments[3] === "theme" && (segments[4] === "light" || segments[4] === "dark")) {
              return { page: "settings/preferences/terminal/theme", scheme: segments[4] };
            }
            if (segments[3] === "custom" && (segments[4] === "light" || segments[4] === "dark")) {
              return { page: "settings/preferences/terminal/custom", scheme: segments[4] };
            }
            return { page: "settings/preferences/terminal" };
          }
          return { page: "settings/preferences" };
        case "servers":
          return { page: "settings/servers" };
        default:
          return { page: "settings" };
      }
    default:
      return { page: "overview" };
  }
}

export function isStartedOnlyToolsSubpage(page: Route["page"]): boolean {
  return (
    page === "tools/tailscale" ||
    page === "tools/tailscale/ssh" ||
    page === "tools/tailscale/taildrop" ||
    page === "tools/usbip" ||
    page === "tools/openconnect" ||
    page === "tools/openvpn"
  );
}
