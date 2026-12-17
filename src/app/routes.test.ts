import { describe, expect, it } from "vitest";

import { isStartedOnlyToolsSubpage, routeFromHash } from "./routes";

describe("routeFromHash", () => {
  it("parses primary pages and defaults unknown hashes to overview", () => {
    expect(routeFromHash("")).toEqual({ page: "overview" });
    expect(routeFromHash("#/")).toEqual({ page: "overview" });
    expect(routeFromHash("#/overview")).toEqual({ page: "overview" });
    expect(routeFromHash("#/groups")).toEqual({ page: "groups" });
    expect(routeFromHash("#/connections")).toEqual({ page: "connections" });
    expect(routeFromHash("#/logs")).toEqual({ page: "logs" });
    expect(routeFromHash("#/tools")).toEqual({ page: "tools" });
    expect(routeFromHash("#/settings")).toEqual({ page: "settings" });
    expect(routeFromHash("#/profile-editor/abc")).toEqual({ page: "overview" });
    expect(routeFromHash("#/unknown/path")).toEqual({ page: "overview" });
  });

  it("parses tools subpages and decodes endpoint tags", () => {
    expect(routeFromHash("#/tools/network-quality")).toEqual({ page: "tools/network-quality" });
    expect(routeFromHash("#/tools/stun")).toEqual({ page: "tools/stun" });
    expect(routeFromHash("#/tools/tailscale/ts%20main")).toEqual({
      page: "tools/tailscale",
      tag: "ts main",
    });
    expect(routeFromHash("#/tools/tailscale/ts%20main/taildrop")).toEqual({
      page: "tools/tailscale/taildrop",
      tag: "ts main",
    });
    expect(routeFromHash("#/tools/usbip/usb%2F1")).toEqual({
      page: "tools/usbip",
      tag: "usb/1",
    });
    expect(routeFromHash("#/tools/openconnect/corp")).toEqual({
      page: "tools/openconnect",
      tag: "corp",
    });
    expect(routeFromHash("#/tools/openvpn/home")).toEqual({
      page: "tools/openvpn",
      tag: "home",
    });
  });

  it("parses SSH and terminal preferences routes cleanly while dropping desktop report routes", () => {
    expect(routeFromHash("#/tools/tailscale/ts1/ssh/peer1?username=alice&terminalType=xterm")).toEqual({
      page: "tools/tailscale/ssh",
      tag: "ts1",
      peerID: "peer1",
      username: "alice",
      terminalType: "xterm",
    });
    expect(routeFromHash("#/settings/preferences/terminal")).toEqual({
      page: "settings/preferences/terminal",
    });
    expect(routeFromHash("#/settings/preferences/terminal/theme/dark")).toEqual({
      page: "settings/preferences/terminal/theme",
      scheme: "dark",
    });
    expect(routeFromHash("#/settings/preferences/terminal/custom/light")).toEqual({
      page: "settings/preferences/terminal/custom",
      scheme: "light",
    });
    expect(routeFromHash("#/tools/crash-reports")).toEqual({ page: "tools" });
    expect(routeFromHash("#/tools/oom-reports/item")).toEqual({ page: "tools" });
    expect(routeFromHash("#/tools/power-reports/item")).toEqual({ page: "tools" });
    expect(routeFromHash("#/settings/app")).toEqual({ page: "settings" });
    expect(routeFromHash("#/settings/core")).toEqual({ page: "settings" });
  });

  it("parses settings subpages and tolerates malformed URI encoding or query strings", () => {
    expect(routeFromHash("#/settings/preferences")).toEqual({ page: "settings/preferences" });
    expect(routeFromHash("#/settings/servers?foo=bar")).toEqual({ page: "settings/servers" });
    expect(routeFromHash("#/tools/tailscale/%E0%A4%A")).toEqual({
      page: "tools/tailscale",
      tag: "%E0%A4%A",
    });
  });
});

describe("route helpers", () => {
  it("identifies started-only tools subpages", () => {
    expect(isStartedOnlyToolsSubpage("tools/tailscale")).toBe(true);
    expect(isStartedOnlyToolsSubpage("tools/tailscale/ssh")).toBe(true);
    expect(isStartedOnlyToolsSubpage("tools/tailscale/taildrop")).toBe(true);
    expect(isStartedOnlyToolsSubpage("tools/usbip")).toBe(true);
    expect(isStartedOnlyToolsSubpage("tools/openconnect")).toBe(true);
    expect(isStartedOnlyToolsSubpage("tools/openvpn")).toBe(true);
    expect(isStartedOnlyToolsSubpage("tools")).toBe(false);
    expect(isStartedOnlyToolsSubpage("tools/network-quality")).toBe(false);
    expect(isStartedOnlyToolsSubpage("tools/stun")).toBe(false);
  });
});
