import type { LogEntry } from "@/api/daemon";
import { formatClockTime, formatDateTime, pad2 } from "@/api/format";
import { LogLevel } from "@/gen/daemon/started_service_pb";
import { stripAnsi } from "@/lib/ansi";

export type LogTimeSource = "parsed" | "uptime" | "received" | "none";

export type LogLevelLabel = "PANIC" | "FATAL" | "ERROR" | "WARN" | "INFO" | "DEBUG" | "TRACE";

export interface ParsedLogEntry {
  id: number;
  level: LogLevel;
  levelLabel: LogLevelLabel;
  timestampMs: number | null;
  uptimeSeconds: number | null;
  timeSource: LogTimeSource;
  rawTime: string | null;
  connectionId: string | null;
  connectionElapsed: string | null;
  subsystem: string | null;
  body: string;
  rawText: string;
}

export interface LocalDayBounds {
  dayKey: string;
  dayStartMs: number;
  dayEndMs: number;
}

export interface FormatLogTimestampOptions {
  startedAt?: number | null;
  locale?: string;
  nowMs?: number;
  includeDate?: boolean;
  dayStartMs?: number;
  dayEndMs?: number;
}

export interface CachedLogTimestampOptions extends FormatLogTimestampOptions {
  /** Precomputed local day key (e.g. from `getLocalDayBounds`) to avoid per-entry `Date` allocation. */
  dayKey?: string;
  /** Precomputed batch cache key (e.g. from `getLogTimeCacheKey`) to avoid per-entry key construction. */
  cacheKey?: string;
}

export interface FormattedLogTimestamp {
  short: string;
  full: string | null;
  timestampMs: number | null;
}

const LEVEL_LABELS: Record<LogLevel, LogLevelLabel> = {
  [LogLevel.PANIC]: "PANIC",
  [LogLevel.FATAL]: "FATAL",
  [LogLevel.ERROR]: "ERROR",
  [LogLevel.WARN]: "WARN",
  [LogLevel.INFO]: "INFO",
  [LogLevel.DEBUG]: "DEBUG",
  [LogLevel.TRACE]: "TRACE",
};

const TOKEN_TO_LEVEL: Record<string, LogLevel> = {
  PANIC: LogLevel.PANIC,
  FATAL: LogLevel.FATAL,
  ERROR: LogLevel.ERROR,
  WARN: LogLevel.WARN,
  WARNING: LogLevel.WARN,
  INFO: LogLevel.INFO,
  DEBUG: LogLevel.DEBUG,
  TRACE: LogLevel.TRACE,
};

const MONTH_INDEX: Record<string, number> = {
  Jan: 0,
  Feb: 1,
  Mar: 2,
  Apr: 3,
  May: 4,
  Jun: 5,
  Jul: 6,
  Aug: 7,
  Sep: 8,
  Oct: 9,
  Nov: 10,
  Dec: 11,
};

// Format 1 (sing-box default): +0900 2026-12-12 22:00:00[.123] ...
const SINGBOX_TIMESTAMP_RE =
  /^([+-]\d{2}:?\d{2}|Z)\s+(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?\s+/;
const SINGBOX_TIMESTAMP_EXACT_RE =
  /^([+-]\d{2}:?\d{2}|Z)\s+(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?$/;

// Format 2 (ISO8601 / RFC3339 / space- or slash-separated): 2026-12-12T22:00:00[.123][Z|+09:00] ...
const ISO_TIMESTAMP_RE =
  /^(\d{4})[-/](\d{2})[-/](\d{2})[T\s](\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(Z|[+-]\d{2}:?\d{2})?\s+/;
const ISO_TIMESTAMP_EXACT_RE =
  /^(\d{4})[-/](\d{2})[-/](\d{2})[T\s](\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(Z|[+-]\d{2}:?\d{2})?$/;

// Format 3 (sing-box / logrus bracketed level): INFO[0005] ... or INFO[2026-12-12T22:00:00+09:00] ...
const LEVEL_BRACKET_RE = /^(PANIC|FATAL|ERROR|WARN|WARNING|INFO|DEBUG|TRACE)\[([^\]]+)\]\s*/;

// Format 4 (bracketed absolute timestamp): [2026-12-12 22:00:00] ... or [+0900 2026-12-12 22:00:00] ...
const BRACKETED_TIMESTAMP_RE = /^\[([^\]]+)\]\s+/;

// Format 5 (syslog / BSD): Dec 13 20:53:44 ...
const SYSLOG_TIMESTAMP_RE =
  /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+(\d{1,2})\s+(\d{2}):(\d{2}):(\d{2})\s+/;

// Leading level token (stripped so level is never duplicated in the body)
const LEVEL_PREFIX_RE = /^(PANIC|FATAL|ERROR|WARN|WARNING|INFO|DEBUG|TRACE)(?:\s+|$)/;

// Optional connection tag: [a1b2c3d4 12ms], [2718281828 3.12s], [2718281828 2m5s], or [a1b2c3d4]
const CONNECTION_TAG_RE =
  /^\[([0-9a-fA-F]+)(?:\s+((?:\d+(?:\.\d+)?(?:ns|us|µs|μs|ms|s|m|h|d))+))?\s*\]\s+/;

// Optional subsystem prefix: inbound/mixed[mixed-in]:, router:, dns:, outbound/direct:
const SUBSYSTEM_RE = /^([a-zA-Z0-9._-]+(?:\/[a-zA-Z0-9._-]+)?(?:\[[^\]]+\])?):\s+/;

const shortMonthDayFormatters = new Map<string, Intl.DateTimeFormat>();
const shortYearMonthDayFormatters = new Map<string, Intl.DateTimeFormat>();

function getMonthDayFormatter(locale?: string): Intl.DateTimeFormat {
  const key = locale ?? "";
  let formatter = shortMonthDayFormatters.get(key);
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat(locale, { month: "short", day: "numeric" });
    shortMonthDayFormatters.set(key, formatter);
  }
  return formatter;
}

function getYearMonthDayFormatter(locale?: string): Intl.DateTimeFormat {
  const key = locale ?? "";
  let formatter = shortYearMonthDayFormatters.get(key);
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat(locale, {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
    shortYearMonthDayFormatters.set(key, formatter);
  }
  return formatter;
}

function isKnownLogLevel(level: LogLevel): boolean {
  return Object.prototype.hasOwnProperty.call(LEVEL_LABELS, level);
}

export function getLogLevelLabel(level: LogLevel): LogLevelLabel {
  return isKnownLogLevel(level) ? LEVEL_LABELS[level] : "INFO";
}

function parseOffsetMinutes(offset: string): number | null {
  if (offset === "Z") {
    return 0;
  }
  const normalized = offset.replace(":", "");
  if (normalized.length !== 5) {
    return null;
  }
  const sign = normalized[0] === "-" ? -1 : normalized[0] === "+" ? 1 : 0;
  if (sign === 0) {
    return null;
  }
  const hours = Number.parseInt(normalized.slice(1, 3), 10);
  const minutes = Number.parseInt(normalized.slice(3, 5), 10);
  if (hours > 23 || minutes > 59) {
    return null;
  }
  return sign * (hours * 60 + minutes);
}

function buildTimestampMs(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  fraction: string | undefined,
  offset: string | undefined,
): number | null {
  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  ) {
    return null;
  }
  const ms = fraction ? Number.parseInt(fraction.slice(0, 3).padEnd(3, "0"), 10) : 0;

  if (offset !== undefined) {
    const offsetMinutes = parseOffsetMinutes(offset);
    if (offsetMinutes === null) {
      return null;
    }
    const utcMs = Date.UTC(year, month - 1, day, hour, minute, second, ms);
    const check = new Date(utcMs);
    if (
      check.getUTCFullYear() !== year ||
      check.getUTCMonth() !== month - 1 ||
      check.getUTCDate() !== day
    ) {
      return null;
    }
    return utcMs - offsetMinutes * 60_000;
  }

  const localDate = new Date(year, month - 1, day, hour, minute, second, ms);
  if (
    localDate.getFullYear() !== year ||
    localDate.getMonth() !== month - 1 ||
    localDate.getDate() !== day
  ) {
    return null;
  }
  return localDate.getTime();
}

function parseExactAbsoluteTimestamp(value: string): number | null {
  const singboxMatch = SINGBOX_TIMESTAMP_EXACT_RE.exec(value);
  if (singboxMatch) {
    const [, offset, y, m, d, hh, mm, ss, frac] = singboxMatch;
    return buildTimestampMs(
      Number.parseInt(y, 10),
      Number.parseInt(m, 10),
      Number.parseInt(d, 10),
      Number.parseInt(hh, 10),
      Number.parseInt(mm, 10),
      Number.parseInt(ss, 10),
      frac,
      offset,
    );
  }
  const isoMatch = ISO_TIMESTAMP_EXACT_RE.exec(value);
  if (isoMatch) {
    const [, y, m, d, hh, mm, ss, frac, tz] = isoMatch;
    return buildTimestampMs(
      Number.parseInt(y, 10),
      Number.parseInt(m, 10),
      Number.parseInt(d, 10),
      Number.parseInt(hh, 10),
      Number.parseInt(mm, 10),
      Number.parseInt(ss, 10),
      frac,
      tz,
    );
  }
  return null;
}

function formatUptimeShort(totalSeconds: number): string {
  const safeSeconds = Math.max(0, Math.floor(totalSeconds));
  const days = Math.floor(safeSeconds / 86400);
  const hours = Math.floor((safeSeconds % 86400) / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const seconds = safeSeconds % 60;
  if (days > 0) {
    return `+${days}d ${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}`;
  }
  if (hours > 0) {
    return `+${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}`;
  }
  return `+${pad2(minutes)}:${pad2(seconds)}`;
}

function formatUptimeHuman(totalSeconds: number): string {
  const safeSeconds = Math.max(0, Math.floor(totalSeconds));
  const days = Math.floor(safeSeconds / 86400);
  const hours = Math.floor((safeSeconds % 86400) / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const seconds = safeSeconds % 60;
  const parts: string[] = [];
  if (days > 0) {
    parts.push(`${days}d`);
  }
  if (hours > 0) {
    parts.push(`${hours}h`);
  }
  if (minutes > 0) {
    parts.push(`${minutes}m`);
  }
  if (seconds > 0 || parts.length === 0) {
    parts.push(`${seconds}s`);
  }
  return `+${parts.join(" ")}`;
}

export function getLocalDayBounds(nowMs: number): LocalDayBounds {
  const date = new Date(nowMs);
  const year = date.getFullYear();
  const month = date.getMonth();
  const day = date.getDate();
  return {
    dayKey: `${year}-${month}-${day}`,
    dayStartMs: new Date(year, month, day).getTime(),
    dayEndMs: new Date(year, month, day + 1).getTime(),
  };
}

export function isSameLocalDay(aMs: number, bMs: number): boolean {
  const a = new Date(aMs);
  const b = new Date(bMs);
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

export function resolveLogTimestampMs(
  entry: Pick<ParsedLogEntry, "timestampMs" | "uptimeSeconds">,
  startedAt: number | null | undefined,
): number | null {
  if (entry.timestampMs !== null && Number.isFinite(entry.timestampMs)) {
    return entry.timestampMs;
  }
  if (
    entry.uptimeSeconds !== null &&
    startedAt !== null &&
    startedAt !== undefined &&
    Number.isFinite(startedAt) &&
    startedAt > 0
  ) {
    return startedAt + entry.uptimeSeconds * 1000;
  }
  return null;
}

export function formatLogTimestamp(
  entry: Pick<ParsedLogEntry, "timestampMs" | "uptimeSeconds" | "rawTime">,
  options: FormatLogTimestampOptions = {},
): FormattedLogTimestamp {
  const resolvedMs = resolveLogTimestampMs(entry, options.startedAt);
  if (resolvedMs !== null) {
    const clock = formatClockTime(resolvedMs);
    const sameDay =
      options.dayStartMs !== undefined && options.dayEndMs !== undefined
        ? resolvedMs >= options.dayStartMs && resolvedMs < options.dayEndMs
        : isSameLocalDay(resolvedMs, options.nowMs ?? Date.now());
    let short: string;
    if (!options.includeDate && sameDay) {
      short = clock;
    } else {
      const nowMs = options.nowMs ?? options.dayStartMs ?? Date.now();
      const resolvedDate = new Date(resolvedMs);
      const sameYear = resolvedDate.getFullYear() === new Date(nowMs).getFullYear();
      const datePrefix = sameYear
        ? getMonthDayFormatter(options.locale).format(resolvedDate)
        : getYearMonthDayFormatter(options.locale).format(resolvedDate);
      short = `${datePrefix} ${clock}`;
    }
    const baseFull = formatDateTime(resolvedMs, options.locale);
    const full =
      entry.uptimeSeconds !== null ? `${baseFull} (${formatUptimeHuman(entry.uptimeSeconds)})` : baseFull;
    return { short, full, timestampMs: resolvedMs };
  }

  if (entry.uptimeSeconds !== null) {
    return {
      short: formatUptimeShort(entry.uptimeSeconds),
      full: formatUptimeHuman(entry.uptimeSeconds),
      timestampMs: null,
    };
  }

  return {
    short: "—",
    full: entry.rawTime,
    timestampMs: null,
  };
}

interface CachedFormattedTime {
  cacheKey: string;
  value: FormattedLogTimestamp;
}

const FORMATTED_TIME_CACHE = new WeakMap<ParsedLogEntry, CachedFormattedTime>();

function localDayKey(ms: number): string {
  const date = new Date(ms);
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

export function getLogTimeCacheKey(options: {
  startedAt?: number | null;
  locale?: string;
  includeDate?: boolean;
  dayKey: string;
}): string {
  return `${options.startedAt ?? ""}|${options.locale ?? ""}|${options.includeDate ? 1 : 0}|${options.dayKey}`;
}

export function getCachedFormattedLogTime(
  entry: ParsedLogEntry,
  options: CachedLogTimestampOptions = {},
): FormattedLogTimestamp {
  const cacheKey =
    options.cacheKey ??
    getLogTimeCacheKey({
      startedAt: options.startedAt,
      locale: options.locale,
      includeDate: options.includeDate,
      dayKey: options.dayKey ?? localDayKey(options.nowMs ?? Date.now()),
    });
  const cached = FORMATTED_TIME_CACHE.get(entry);
  if (cached !== undefined && cached.cacheKey === cacheKey) {
    return cached.value;
  }
  const value = formatLogTimestamp(entry, options);
  FORMATTED_TIME_CACHE.set(entry, { cacheKey, value });
  return value;
}

export function matchesLogSearch(
  entry: ParsedLogEntry,
  rawQuery: string,
  formattedTime?: FormattedLogTimestamp,
): boolean {
  const query = rawQuery.trim().toLowerCase();
  if (query === "") {
    return true;
  }
  if (
    entry.levelLabel.toLowerCase().includes(query) ||
    entry.body.toLowerCase().includes(query) ||
    (entry.subsystem !== null && entry.subsystem.toLowerCase().includes(query)) ||
    (entry.connectionId !== null && entry.connectionId.toLowerCase().includes(query)) ||
    (entry.connectionElapsed !== null && entry.connectionElapsed.toLowerCase().includes(query)) ||
    entry.rawText.toLowerCase().includes(query)
  ) {
    return true;
  }
  if (formattedTime !== undefined) {
    if (
      formattedTime.short.toLowerCase().includes(query) ||
      (formattedTime.full !== null && formattedTime.full.toLowerCase().includes(query))
    ) {
      return true;
    }
  }
  return false;
}

export function parseLogEntry(entry: LogEntry, nowMs: number = Date.now()): ParsedLogEntry {
  const rawText = stripAnsi(entry.message);
  let remainder = rawText.trimStart();

  let timestampMs: number | null = null;
  let uptimeSeconds: number | null = null;
  let timeSource: LogTimeSource = "none";
  let rawTime: string | null = null;
  let parsedLevel: LogLevel | null = null;
  let levelStripped = false;

  const singboxMatch = SINGBOX_TIMESTAMP_RE.exec(remainder);
  if (singboxMatch) {
    const [fullMatch, offset, y, m, d, hh, mm, ss, frac] = singboxMatch;
    const parsed = buildTimestampMs(
      Number.parseInt(y, 10),
      Number.parseInt(m, 10),
      Number.parseInt(d, 10),
      Number.parseInt(hh, 10),
      Number.parseInt(mm, 10),
      Number.parseInt(ss, 10),
      frac,
      offset,
    );
    if (parsed !== null) {
      timestampMs = parsed;
      timeSource = "parsed";
      rawTime = fullMatch.trim();
      remainder = remainder.slice(fullMatch.length);
    }
  }

  if (timeSource === "none") {
    const isoMatch = ISO_TIMESTAMP_RE.exec(remainder);
    if (isoMatch) {
      const [fullMatch, y, m, d, hh, mm, ss, frac, tz] = isoMatch;
      const parsed = buildTimestampMs(
        Number.parseInt(y, 10),
        Number.parseInt(m, 10),
        Number.parseInt(d, 10),
        Number.parseInt(hh, 10),
        Number.parseInt(mm, 10),
        Number.parseInt(ss, 10),
        frac,
        tz,
      );
      if (parsed !== null) {
        timestampMs = parsed;
        timeSource = "parsed";
        rawTime = fullMatch.trim();
        remainder = remainder.slice(fullMatch.length);
      }
    }
  }

  if (timeSource === "none") {
    const levelBracketMatch = LEVEL_BRACKET_RE.exec(remainder);
    if (levelBracketMatch) {
      const [fullMatch, token, inner] = levelBracketMatch;
      const trimmedInner = inner.trim();
      if (/^\d+$/.test(trimmedInner)) {
        uptimeSeconds = Number.parseInt(trimmedInner, 10);
        timeSource = "uptime";
        rawTime = `+${uptimeSeconds}s`;
        parsedLevel = TOKEN_TO_LEVEL[token] ?? null;
        levelStripped = true;
        remainder = remainder.slice(fullMatch.length);
      } else {
        const parsed = parseExactAbsoluteTimestamp(trimmedInner);
        if (parsed !== null) {
          timestampMs = parsed;
          timeSource = "parsed";
          rawTime = trimmedInner;
          parsedLevel = TOKEN_TO_LEVEL[token] ?? null;
          levelStripped = true;
          remainder = remainder.slice(fullMatch.length);
        }
      }
    }
  }

  if (timeSource === "none") {
    const bracketedMatch = BRACKETED_TIMESTAMP_RE.exec(remainder);
    if (bracketedMatch) {
      const [fullMatch, inner] = bracketedMatch;
      const trimmedInner = inner.trim();
      const parsed = parseExactAbsoluteTimestamp(trimmedInner);
      if (parsed !== null) {
        timestampMs = parsed;
        timeSource = "parsed";
        rawTime = trimmedInner;
        remainder = remainder.slice(fullMatch.length);
      }
    }
  }

  if (timeSource === "none") {
    const syslogMatch = SYSLOG_TIMESTAMP_RE.exec(remainder);
    if (syslogMatch) {
      const [fullMatch, mon, d, hh, mm, ss] = syslogMatch;
      const monthIndex = MONTH_INDEX[mon];
      if (monthIndex !== undefined) {
        const nowDate = new Date(nowMs);
        let year = nowDate.getFullYear();
        let parsed = buildTimestampMs(
          year,
          monthIndex + 1,
          Number.parseInt(d, 10),
          Number.parseInt(hh, 10),
          Number.parseInt(mm, 10),
          Number.parseInt(ss, 10),
          undefined,
          undefined,
        );
        if (parsed !== null && parsed - nowMs > 24 * 60 * 60 * 1000) {
          year -= 1;
          parsed = buildTimestampMs(
            year,
            monthIndex + 1,
            Number.parseInt(d, 10),
            Number.parseInt(hh, 10),
            Number.parseInt(mm, 10),
            Number.parseInt(ss, 10),
            undefined,
            undefined,
          );
        }
        if (parsed !== null) {
          timestampMs = parsed;
          timeSource = "parsed";
          rawTime = fullMatch.trim();
          remainder = remainder.slice(fullMatch.length);
        }
      }
    }
  }

  if (timeSource === "none" && entry.receivedAt !== null && Number.isFinite(entry.receivedAt)) {
    timestampMs = entry.receivedAt;
    timeSource = "received";
  }

  if (!levelStripped) {
    const levelMatch = LEVEL_PREFIX_RE.exec(remainder);
    if (levelMatch) {
      parsedLevel = TOKEN_TO_LEVEL[levelMatch[1]] ?? null;
      remainder = remainder.slice(levelMatch[0].length);
    }
  }

  const level: LogLevel = isKnownLogLevel(entry.level)
    ? entry.level
    : (parsedLevel ?? LogLevel.INFO);
  const levelLabel = LEVEL_LABELS[level];

  let connectionId: string | null = null;
  let connectionElapsed: string | null = null;
  const connectionMatch = CONNECTION_TAG_RE.exec(remainder);
  if (connectionMatch) {
    connectionId = connectionMatch[1].trim();
    const rawElapsed = connectionMatch[2]?.trim() ?? "";
    connectionElapsed = rawElapsed !== "" ? rawElapsed : null;
    remainder = remainder.slice(connectionMatch[0].length);
  }

  let subsystem: string | null = null;
  const subsystemMatch = SUBSYSTEM_RE.exec(remainder);
  if (subsystemMatch) {
    subsystem = subsystemMatch[1];
    remainder = remainder.slice(subsystemMatch[0].length);
  }

  const trimmedBody = remainder.trim();
  const body = trimmedBody !== "" ? trimmedBody : rawText;

  return {
    id: entry.id,
    level,
    levelLabel,
    timestampMs,
    uptimeSeconds,
    timeSource,
    rawTime,
    connectionId,
    connectionElapsed,
    subsystem,
    body,
    rawText,
  };
}
