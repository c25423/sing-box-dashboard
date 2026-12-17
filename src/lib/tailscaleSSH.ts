import type { TailscalePeer } from "../gen/daemon/started_service_pb";
import { loadStoredJson, saveStoredJson } from "./storage";
import { allPeers, peerDisplayName } from "./tailscale";

export { allPeers, peerDisplayName };

export interface TailscaleSSHPrefs {
  username: string;
  terminalType: string;
  remember: boolean;
}

export interface SSHSessionOptions {
  endpointTag: string;
  peerAddress: string;
  peerName: string;
  username: string;
  terminalType: string;
  hostKeys: string[];
}

const SSH_PREFS_KEY = "tailscale-ssh";
export const SSH_DEFAULT_USERNAME = "root";
export const SSH_DEFAULT_TERMINAL_TYPE = "xterm-256color";

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function loadSSHPrefs(): Record<string, TailscaleSSHPrefs> {
  const parsed = loadStoredJson(SSH_PREFS_KEY);
  const result: Record<string, TailscaleSSHPrefs> = Object.create(null);
  if (!isRecord(parsed)) {
    return result;
  }
  for (const [key, value] of Object.entries(parsed)) {
    if (!isRecord(value)) {
      continue;
    }
    if (
      typeof value.username !== "string" ||
      typeof value.terminalType !== "string" ||
      typeof value.remember !== "boolean"
    ) {
      continue;
    }
    result[key] = {
      username: value.username,
      terminalType: value.terminalType,
      remember: value.remember,
    };
  }
  return result;
}

export function saveSSHPrefs(stableID: string, prefs: TailscaleSSHPrefs) {
  const map = loadSSHPrefs();
  map[stableID] = prefs;
  saveStoredJson(SSH_PREFS_KEY, map);
}

// Default theme names match sing-box-for-apple.
export const DEFAULT_LIGHT_THEME_NAME = "Alabaster";
export const DEFAULT_DARK_THEME_NAME = "Afterglow";

export interface TerminalConfig {
  symbolBarAlwaysShow: boolean;

  lightThemeName: string;
  darkThemeName: string;
  lightThemeCustom: string;
  darkThemeCustom: string;

  fontFamily: string;
  fontSize: number;
}

const TERMINAL_CONFIG_KEY = "terminal-config";
export const TERMINAL_CONFIG_EVENT = "sing-box-dashboard:terminal-config";

export const DEFAULT_TERMINAL_FONT_SIZE = 13;
export const MIN_TERMINAL_FONT_SIZE = 8;
export const MAX_TERMINAL_FONT_SIZE = 64;

const DEFAULT_TERMINAL_CONFIG: TerminalConfig = {
  symbolBarAlwaysShow: false,
  lightThemeName: DEFAULT_LIGHT_THEME_NAME,
  darkThemeName: DEFAULT_DARK_THEME_NAME,
  lightThemeCustom: "",
  darkThemeCustom: "",
  fontFamily: "",
  fontSize: DEFAULT_TERMINAL_FONT_SIZE,
};

export function isValidTerminalFontSize(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= MIN_TERMINAL_FONT_SIZE &&
    value <= MAX_TERMINAL_FONT_SIZE
  );
}

export function loadTerminalConfig(): TerminalConfig {
  const parsed = loadStoredJson(TERMINAL_CONFIG_KEY);
  if (!isRecord(parsed)) {
    return { ...DEFAULT_TERMINAL_CONFIG };
  }
  return {
    symbolBarAlwaysShow:
      typeof parsed.symbolBarAlwaysShow === "boolean"
        ? parsed.symbolBarAlwaysShow
        : DEFAULT_TERMINAL_CONFIG.symbolBarAlwaysShow,
    lightThemeName:
      typeof parsed.lightThemeName === "string"
        ? parsed.lightThemeName
        : DEFAULT_TERMINAL_CONFIG.lightThemeName,
    darkThemeName:
      typeof parsed.darkThemeName === "string"
        ? parsed.darkThemeName
        : DEFAULT_TERMINAL_CONFIG.darkThemeName,
    lightThemeCustom:
      typeof parsed.lightThemeCustom === "string"
        ? parsed.lightThemeCustom
        : DEFAULT_TERMINAL_CONFIG.lightThemeCustom,
    darkThemeCustom:
      typeof parsed.darkThemeCustom === "string"
        ? parsed.darkThemeCustom
        : DEFAULT_TERMINAL_CONFIG.darkThemeCustom,
    fontFamily:
      typeof parsed.fontFamily === "string"
        ? parsed.fontFamily
        : DEFAULT_TERMINAL_CONFIG.fontFamily,
    fontSize: isValidTerminalFontSize(parsed.fontSize)
      ? parsed.fontSize
      : DEFAULT_TERMINAL_CONFIG.fontSize,
  };
}

export function saveTerminalConfig(config: TerminalConfig) {
  saveStoredJson(TERMINAL_CONFIG_KEY, config);
  window.dispatchEvent(new Event(TERMINAL_CONFIG_EVENT));
}

export function peerSSHAddress(peer: TailscalePeer): string {
  return (
    peer.tailscaleIPs.find((address) => !address.includes(":")) ??
    peer.tailscaleIPs[0] ??
    peer.dnsName
  );
}

export function peerSSHAvailable(peer: TailscalePeer): boolean {
  return peer.online && peer.sshHostKeys.length > 0 && peer.tailscaleIPs.length > 0;
}

export function sshSessionPath(
  endpointTag: string,
  peerStableID: string,
  username: string,
  terminalType: string,
): string {
  const query = new URLSearchParams({ username, terminalType });
  return (
    `tools/tailscale/${encodeURIComponent(endpointTag)}/ssh/${encodeURIComponent(peerStableID)}` +
    `?${query.toString()}`
  );
}

export function buildSSHSession(
  endpointTag: string,
  peer: TailscalePeer,
  username: string,
  terminalType: string,
): SSHSessionOptions {
  return {
    endpointTag,
    peerAddress: peerSSHAddress(peer),
    peerName: peerDisplayName(peer),
    username,
    terminalType,
    hostKeys: peer.sshHostKeys,
  };
}
