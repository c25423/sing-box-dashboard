import { describe, expect, it } from "vitest";

import type { LogEntry } from "@/api/daemon";
import { formatClockTime, formatDateTime } from "@/api/format";
import { LogLevel } from "@/gen/daemon/started_service_pb";
import {
  formatLogTimestamp,
  getCachedFormattedLogTime,
  getLocalDayBounds,
  getLogLevelLabel,
  getLogTimeCacheKey,
  matchesLogSearch,
  parseLogEntry,
  resolveLogTimestampMs,
} from "./logParser";

function makeEntry(overrides: Partial<LogEntry> = {}): LogEntry {
  return {
    id: 1,
    level: LogLevel.INFO,
    message: "",
    receivedAt: null,
    ...overrides,
  };
}

describe("parseLogEntry", () => {
  it("strips ANSI SGR escape sequences, parses sing-box default timestamp to epoch ms, and preserves rawText", () => {
    const entry = makeEntry({
      id: 10,
      level: LogLevel.INFO,
      message:
        "\x1b[37m+0900 2026-12-12 22:00:00\x1b[0m \x1b[36mINFO\x1b[0m \x1b[32m[a1b2c3d4 12ms]\x1b[0m \x1b[1minbound/mixed[mixed-in]:\x1b[0m accepted tcp",
    });

    const parsed = parseLogEntry(entry);

    expect(parsed).toEqual({
      id: 10,
      level: LogLevel.INFO,
      levelLabel: "INFO",
      timestampMs: Date.parse("2026-12-12T22:00:00+09:00"),
      uptimeSeconds: null,
      timeSource: "parsed",
      rawTime: "+0900 2026-12-12 22:00:00",
      connectionId: "a1b2c3d4",
      connectionElapsed: "12ms",
      subsystem: "inbound/mixed[mixed-in]",
      body: "accepted tcp",
      rawText: "+0900 2026-12-12 22:00:00 INFO [a1b2c3d4 12ms] inbound/mixed[mixed-in]: accepted tcp",
    });
  });

  it("parses sing-box default timestamp format with negative offset and fractional seconds", () => {
    const entry = makeEntry({
      level: LogLevel.WARN,
      message: "-0500 2026-01-09 08:04:05.789 WARN router: fallback rule matched",
    });

    const parsed = parseLogEntry(entry);

    expect(parsed.timestampMs).toBe(Date.parse("2026-01-09T08:04:05.789-05:00"));
    expect(parsed.rawTime).toBe("-0500 2026-01-09 08:04:05.789");
    expect(parsed.timeSource).toBe("parsed");
    expect(parsed.level).toBe(LogLevel.WARN);
    expect(parsed.levelLabel).toBe("WARN");
    expect(parsed.subsystem).toBe("router");
    expect(parsed.body).toBe("fallback rule matched");
  });

  it("parses ISO8601, space-separated, and Go slash-separated timestamps", () => {
    const utc = parseLogEntry(
      makeEntry({
        level: LogLevel.ERROR,
        message: "2026-12-12T22:15:30.123456Z ERROR dns: lookup failed",
      }),
    );
    expect(utc.timestampMs).toBe(Date.parse("2026-12-12T22:15:30.123Z"));
    expect(utc.timeSource).toBe("parsed");
    expect(utc.subsystem).toBe("dns");
    expect(utc.body).toBe("lookup failed");

    const withOffset = parseLogEntry(
      makeEntry({
        level: LogLevel.DEBUG,
        message: "2026-12-12T07:08:09+09:00 DEBUG outbound/direct: dialed",
      }),
    );
    expect(withOffset.timestampMs).toBe(Date.parse("2026-12-12T07:08:09+09:00"));
    expect(withOffset.timeSource).toBe("parsed");
    expect(withOffset.subsystem).toBe("outbound/direct");
    expect(withOffset.body).toBe("dialed");

    const spaceSep = parseLogEntry(
      makeEntry({
        level: LogLevel.WARN,
        message: "2026-12-12 14:20:00 WARNING tls: certificate expires soon",
      }),
    );
    expect(spaceSep.timestampMs).toBe(new Date(2026, 11, 12, 14, 20, 0, 0).getTime());
    expect(spaceSep.timeSource).toBe("parsed");
    expect(spaceSep.subsystem).toBe("tls");
    expect(spaceSep.body).toBe("certificate expires soon");

    const goSlash = parseLogEntry(
      makeEntry({
        level: LogLevel.INFO,
        message: "2026/12/12 09:08:07.5 INFO router: reloaded",
      }),
    );
    expect(goSlash.timestampMs).toBe(new Date(2026, 11, 12, 9, 8, 7, 500).getTime());
    expect(goSlash.timeSource).toBe("parsed");
    expect(goSlash.subsystem).toBe("router");
    expect(goSlash.body).toBe("reloaded");
  });

  it("parses bracketed level timestamps and standalone bracketed timestamps", () => {
    const logrusFull = parseLogEntry(
      makeEntry({
        level: LogLevel.INFO,
        message: "INFO[2026-12-12T22:00:00+09:00] dns: cache warmed",
      }),
    );
    expect(logrusFull.timestampMs).toBe(Date.parse("2026-12-12T22:00:00+09:00"));
    expect(logrusFull.timeSource).toBe("parsed");
    expect(logrusFull.subsystem).toBe("dns");
    expect(logrusFull.body).toBe("cache warmed");

    const bracketed = parseLogEntry(
      makeEntry({
        level: LogLevel.WARN,
        message: "[+0900 2026-12-12 22:00:00] WARN router: fallback",
      }),
    );
    expect(bracketed.timestampMs).toBe(Date.parse("2026-12-12T22:00:00+09:00"));
    expect(bracketed.timeSource).toBe("parsed");
    expect(bracketed.subsystem).toBe("router");
    expect(bracketed.body).toBe("fallback");
  });

  it("parses syslog timestamps and handles year rollover", () => {
    const nowJan = new Date(2026, 0, 1, 0, 5, 0).getTime();
    const decLog = parseLogEntry(
      makeEntry({
        level: LogLevel.INFO,
        message: "Dec 31 23:59:58 INFO router: rollover",
      }),
      nowJan,
    );
    expect(decLog.timestampMs).toBe(new Date(2025, 11, 31, 23, 59, 58, 0).getTime());
    expect(decLog.timeSource).toBe("parsed");
    expect(decLog.subsystem).toBe("router");
    expect(decLog.body).toBe("rollover");
  });

  it("parses sing-box BaseTime uptime format into uptimeSeconds", () => {
    const shortUptime = parseLogEntry(
      makeEntry({
        level: LogLevel.INFO,
        message: "INFO[0005] [12345678 12ms] inbound/mixed[in]: inbound connection",
      }),
    );
    expect(shortUptime.uptimeSeconds).toBe(5);
    expect(shortUptime.timestampMs).toBeNull();
    expect(shortUptime.timeSource).toBe("uptime");
    expect(shortUptime.connectionId).toBe("12345678");
    expect(shortUptime.connectionElapsed).toBe("12ms");
    expect(shortUptime.subsystem).toBe("inbound/mixed[in]");
    expect(shortUptime.body).toBe("inbound connection");

    const ansiUptime = parseLogEntry(
      makeEntry({
        level: LogLevel.INFO,
        message: "\x1b[36mINFO\x1b[0m[0125] \x1b[32m[a1b2c3d4 8ms]\x1b[0m dns: resolved",
      }),
    );
    expect(ansiUptime.uptimeSeconds).toBe(125);
    expect(ansiUptime.timeSource).toBe("uptime");
    expect(ansiUptime.connectionId).toBe("a1b2c3d4");
    expect(ansiUptime.connectionElapsed).toBe("8ms");
    expect(ansiUptime.subsystem).toBe("dns");
    expect(ansiUptime.body).toBe("resolved");
  });

  it("does not strip a second uppercase level word after uptime prefix", () => {
    const parsed = parseLogEntry(
      makeEntry({
        level: LogLevel.INFO,
        message: "INFO[0002] ERROR count is 0",
      }),
    );
    expect(parsed.body).toBe("ERROR count is 0");
  });

  it("rejects impossible calendar dates instead of rolling over", () => {
    const badDate = parseLogEntry(
      makeEntry({
        level: LogLevel.INFO,
        message: "2026-02-31 22:00:00 INFO bogus date",
      }),
    );
    expect(badDate.timestampMs).toBeNull();
    expect(badDate.timeSource).toBe("none");
  });

  it("uses receivedAt for timestamp-less live entries", () => {
    const receivedAt = new Date(2026, 11, 12, 9, 5, 42).getTime();

    const parsed = parseLogEntry(
      makeEntry({
        level: LogLevel.INFO,
        message: "INFO sing-box started (0.04s)",
        receivedAt,
      }),
    );

    expect(parsed.timeSource).toBe("received");
    expect(parsed.timestampMs).toBe(receivedAt);
    expect(parsed.body).toBe("sing-box started (0.04s)");
  });

  it("returns timeSource 'none' for timestamp-less reset backlog entries", () => {
    const parsed = parseLogEntry(
      makeEntry({
        level: LogLevel.INFO,
        message: "sing-box started (0.05s)",
        receivedAt: null,
      }),
    );

    expect(parsed.timeSource).toBe("none");
    expect(parsed.timestampMs).toBeNull();
    expect(parsed.uptimeSeconds).toBeNull();
    expect(parsed.connectionId).toBeNull();
    expect(parsed.connectionElapsed).toBeNull();
    expect(parsed.subsystem).toBeNull();
    expect(parsed.body).toBe("sing-box started (0.05s)");
  });

  it("splits connection ID and elapsed duration and ignores non-hex brackets", () => {
    const withDuration = parseLogEntry(
      makeEntry({
        message: "+0900 2026-12-12 22:00:00 INFO [deadbeef 45ms] router: matched rule",
      }),
    );
    expect(withDuration.connectionId).toBe("deadbeef");
    expect(withDuration.connectionElapsed).toBe("45ms");
    expect(withDuration.subsystem).toBe("router");
    expect(withDuration.body).toBe("matched rule");

    const decimalWithSeconds = parseLogEntry(
      makeEntry({
        message: "+0900 2026-12-12 22:00:00 ERROR [2718281828  3.12s ] outbound/vless[jp-01]: timeout",
      }),
    );
    expect(decimalWithSeconds.connectionId).toBe("2718281828");
    expect(decimalWithSeconds.connectionElapsed).toBe("3.12s");
    expect(decimalWithSeconds.subsystem).toBe("outbound/vless[jp-01]");
    expect(decimalWithSeconds.body).toBe("timeout");

    const multiUnitDuration = parseLogEntry(
      makeEntry({
        message: "+0900 2026-12-12 22:00:00 INFO [2718281828 2m5s] outbound/direct: closed",
      }),
    );
    expect(multiUnitDuration.connectionId).toBe("2718281828");
    expect(multiUnitDuration.connectionElapsed).toBe("2m5s");
    expect(multiUnitDuration.subsystem).toBe("outbound/direct");
    expect(multiUnitDuration.body).toBe("closed");

    const microDuration = parseLogEntry(
      makeEntry({
        message: "+0900 2026-12-12 22:00:00 DEBUG [a1b2c3d4 500µs] dns: cache hit",
      }),
    );
    expect(microDuration.connectionId).toBe("a1b2c3d4");
    expect(microDuration.connectionElapsed).toBe("500µs");

    const hexOnly = parseLogEntry(
      makeEntry({
        message: "+0900 2026-12-12 22:00:00 INFO [A1B2C3D4] connection closed",
      }),
    );
    expect(hexOnly.connectionId).toBe("A1B2C3D4");
    expect(hexOnly.connectionElapsed).toBeNull();
    expect(hexOnly.subsystem).toBeNull();
    expect(hexOnly.body).toBe("connection closed");

    const trailingSpaceOnly = parseLogEntry(
      makeEntry({
        message: "+0900 2026-12-12 22:00:00 INFO [A1B2C3D4  ] connection closed",
      }),
    );
    expect(trailingSpaceOnly.connectionId).toBe("A1B2C3D4");
    expect(trailingSpaceOnly.connectionElapsed).toBeNull();

    const nonDurationBracket = parseLogEntry(
      makeEntry({
        message: "+0900 2026-12-12 22:00:00 WARN [404 Not Found] upstream error",
      }),
    );
    expect(nonDurationBracket.connectionId).toBeNull();
    expect(nonDurationBracket.connectionElapsed).toBeNull();
    expect(nonDurationBracket.body).toBe("[404 Not Found] upstream error");

    const countBracket = parseLogEntry(
      makeEntry({
        message: "+0900 2026-12-12 22:00:00 INFO [1 of 3] retrying",
      }),
    );
    expect(countBracket.connectionId).toBeNull();
    expect(countBracket.connectionElapsed).toBeNull();
    expect(countBracket.body).toBe("[1 of 3] retrying");

    const nonHex = parseLogEntry(
      makeEntry({
        message: "+0900 2026-12-12 22:00:00 INFO [not-hex] literal bracketed text",
      }),
    );
    expect(nonHex.connectionId).toBeNull();
    expect(nonHex.connectionElapsed).toBeNull();
    expect(nonHex.body).toBe("[not-hex] literal bracketed text");
  });

  it("extracts subsystem prefixes cleanly and avoids false positives on URLs and host:port", () => {
    const nested = parseLogEntry(
      makeEntry({
        message: "+0900 2026-12-12 22:00:00 INFO inbound/mixed[in]: accepted from 127.0.0.1:54321",
      }),
    );
    expect(nested.subsystem).toBe("inbound/mixed[in]");
    expect(nested.body).toBe("accepted from 127.0.0.1:54321");

    const urlMessage = parseLogEntry(
      makeEntry({
        message: "+0900 2026-12-12 22:00:00 INFO https://example.com/path loaded",
      }),
    );
    expect(urlMessage.subsystem).toBeNull();
    expect(urlMessage.body).toBe("https://example.com/path loaded");

    const hostPort = parseLogEntry(
      makeEntry({
        message: "+0900 2026-12-12 22:00:00 INFO 127.0.0.1:8080 listening",
      }),
    );
    expect(hostPort.subsystem).toBeNull();
    expect(hostPort.body).toBe("127.0.0.1:8080 listening");
  });

  it("uses authoritative protobuf LogLevel and falls back to parsed token only when out of range", () => {
    const authoritative = parseLogEntry(
      makeEntry({
        level: LogLevel.ERROR,
        message: "+0900 2026-12-12 22:00:00 WARN router: severity promoted",
      }),
    );
    expect(authoritative.level).toBe(LogLevel.ERROR);
    expect(authoritative.levelLabel).toBe("ERROR");
    expect(authoritative.subsystem).toBe("router");
    expect(authoritative.body).toBe("severity promoted");

    const fallbackFromText = parseLogEntry(
      makeEntry({
        level: 99 as LogLevel,
        message: "+0900 2026-12-12 22:00:00 TRACE dns: query details",
      }),
    );
    expect(fallbackFromText.level).toBe(LogLevel.TRACE);
    expect(fallbackFromText.levelLabel).toBe("TRACE");

    const fallbackFromUptime = parseLogEntry(
      makeEntry({
        level: -1 as LogLevel,
        message: "FATAL[0001] bind failed",
      }),
    );
    expect(fallbackFromUptime.level).toBe(LogLevel.FATAL);
    expect(fallbackFromUptime.levelLabel).toBe("FATAL");

    const fallbackDefault = parseLogEntry(
      makeEntry({
        level: 999 as LogLevel,
        message: "plain message without level token",
      }),
    );
    expect(fallbackDefault.level).toBe(LogLevel.INFO);
    expect(fallbackDefault.levelLabel).toBe("INFO");
  });

  it("maps every known protobuf LogLevel enum value to its short uppercase label", () => {
    const cases: [LogLevel, string][] = [
      [LogLevel.PANIC, "PANIC"],
      [LogLevel.FATAL, "FATAL"],
      [LogLevel.ERROR, "ERROR"],
      [LogLevel.WARN, "WARN"],
      [LogLevel.INFO, "INFO"],
      [LogLevel.DEBUG, "DEBUG"],
      [LogLevel.TRACE, "TRACE"],
    ];

    for (const [level, expected] of cases) {
      expect(getLogLevelLabel(level)).toBe(expected);
      expect(parseLogEntry(makeEntry({ level, message: "msg" })).levelLabel).toBe(expected);
    }
  });

  it("handles edge cases: empty message, header-only message, leading spaces, and level-like words", () => {
    const empty = parseLogEntry(makeEntry({ message: "" }));
    expect(empty.body).toBe("");
    expect(empty.rawText).toBe("");
    expect(empty.timeSource).toBe("none");

    const headerOnly = parseLogEntry(
      makeEntry({
        level: LogLevel.INFO,
        message: "+0900 2026-12-12 22:00:00 INFO   ",
      }),
    );
    expect(headerOnly.timestampMs).toBe(Date.parse("2026-12-12T22:00:00+09:00"));
    expect(headerOnly.body).toBe("+0900 2026-12-12 22:00:00 INFO   ");

    const leadingSpace = parseLogEntry(
      makeEntry({
        level: LogLevel.INFO,
        message: "  +0900 2026-12-12 22:00:00 INFO dns: trimmed",
      }),
    );
    expect(leadingSpace.timestampMs).toBe(Date.parse("2026-12-12T22:00:00+09:00"));
    expect(leadingSpace.subsystem).toBe("dns");
    expect(leadingSpace.body).toBe("trimmed");

    const levelLikeWord = parseLogEntry(
      makeEntry({
        level: LogLevel.INFO,
        message: "INFORMATION: do not strip partial word",
      }),
    );
    expect(levelLikeWord.subsystem).toBe("INFORMATION");
    expect(levelLikeWord.body).toBe("do not strip partial word");
  });
});

describe("formatLogTimestamp", () => {
  it("resolves uptime entries into local wall-clock timestamps when startedAt is available", () => {
    const startedAt = new Date(2026, 11, 13, 19, 0, 0).getTime();
    const nowMs = new Date(2026, 11, 13, 20, 0, 0).getTime();
    const parsed = parseLogEntry(
      makeEntry({
        level: LogLevel.INFO,
        message: "INFO[0125] router: matched",
      }),
    );

    const expectedMs = startedAt + 125_000;
    expect(resolveLogTimestampMs(parsed, startedAt)).toBe(expectedMs);

    const formatted = formatLogTimestamp(parsed, { startedAt, locale: "en-US", nowMs });
    expect(formatted.timestampMs).toBe(expectedMs);
    expect(formatted.short).toBe(formatClockTime(expectedMs));
    expect(formatted.full).toBe(`${formatDateTime(expectedMs, "en-US")} (+2m 5s)`);
  });

  it("falls back to human-readable uptime when startedAt is unavailable", () => {
    const short = parseLogEntry(makeEntry({ message: "INFO[0005] started" }));
    expect(formatLogTimestamp(short, { startedAt: null })).toEqual({
      short: "+00:05",
      full: "+5s",
      timestampMs: null,
    });

    const hour = parseLogEntry(makeEntry({ message: "DEBUG[3661] dns: ok" }));
    expect(formatLogTimestamp(hour, { startedAt: null })).toEqual({
      short: "+01:01:01",
      full: "+1h 1m 1s",
      timestampMs: null,
    });

    const multiDay = parseLogEntry(makeEntry({ message: "INFO[123456] long running" }));
    expect(formatLogTimestamp(multiDay, { startedAt: null })).toEqual({
      short: "+1d 10:17:36",
      full: "+1d 10h 17m 36s",
      timestampMs: null,
    });
  });

  it("includes short date for entries from a different day or when includeDate is true", () => {
    const todayNow = new Date(2026, 11, 13, 20, 0, 0).getTime();
    const sameDayTs = new Date(2026, 11, 13, 9, 5, 42).getTime();
    const yesterdayTs = new Date(2026, 11, 12, 22, 15, 0).getTime();
    const prevYearTs = new Date(2025, 11, 31, 23, 59, 58).getTime();

    const sameDay = parseLogEntry(makeEntry({ message: "INFO a", receivedAt: sameDayTs }));
    expect(
      formatLogTimestamp(sameDay, { locale: "en-US", nowMs: todayNow }).short,
    ).toBe("09:05:42");
    expect(
      formatLogTimestamp(sameDay, { locale: "en-US", nowMs: todayNow, includeDate: true }).short,
    ).toBe("Dec 13 09:05:42");

    const yesterday = parseLogEntry(makeEntry({ message: "INFO b", receivedAt: yesterdayTs }));
    expect(
      formatLogTimestamp(yesterday, { locale: "en-US", nowMs: todayNow }).short,
    ).toBe("Dec 12 22:15:00");

    const prevYear = parseLogEntry(makeEntry({ message: "INFO c", receivedAt: prevYearTs }));
    expect(
      formatLogTimestamp(prevYear, { locale: "en-US", nowMs: todayNow }).short,
    ).toBe("Dec 31, 2025 23:59:58");
  });

  it("returns em-dash when no timestamp is available", () => {
    const entry = parseLogEntry(makeEntry({ message: "plain log line" }));
    expect(formatLogTimestamp(entry)).toEqual({
      short: "—",
      full: null,
      timestampMs: null,
    });
  });
});

describe("matchesLogSearch & timestamp caching", () => {
  it("caches formatted timestamps per local day/locale/includeDate and matches local formatted clock strings", () => {
    const todayNow = new Date(2026, 11, 13, 20, 0, 0).getTime();
    const uptimeEntry = parseLogEntry(
      makeEntry({
        level: LogLevel.WARN,
        message: "WARN[0065] router: fallback",
      }),
    );
    const startedAt = new Date(2026, 11, 13, 19, 10, 0).getTime();
    const formatted1 = getCachedFormattedLogTime(uptimeEntry, {
      startedAt,
      locale: "en-US",
      nowMs: todayNow,
      includeDate: false,
    });
    const formatted2 = getCachedFormattedLogTime(uptimeEntry, {
      startedAt,
      locale: "en-US",
      nowMs: todayNow + 30_000,
      includeDate: false,
    });
    expect(formatted1).toBe(formatted2);
    expect(formatted1.short).toBe(formatClockTime(startedAt + 65_000));

    // Matches displayed local clock ("19:11:05") even though rawText only has "+0065"/WARN[0065].
    expect(matchesLogSearch(uptimeEntry, "19:11:05", formatted1)).toBe(true);
    expect(matchesLogSearch(uptimeEntry, "warn", formatted1)).toBe(true);
    expect(matchesLogSearch(uptimeEntry, "fallback", formatted1)).toBe(true);
    expect(matchesLogSearch(uptimeEntry, "nonexistent", formatted1)).toBe(false);

    const connEntry = parseLogEntry(
      makeEntry({
        level: LogLevel.INFO,
        message: "+0900 2026-12-12 22:00:00 INFO [2718281828 2m5s] router: matched",
      }),
    );
    expect(matchesLogSearch(connEntry, "2718281828")).toBe(true);
    expect(matchesLogSearch(connEntry, "2m5s")).toBe(true);
    expect(matchesLogSearch(connEntry, "2718281828 2m5s")).toBe(true);
    expect(matchesLogSearch(connEntry, "999999")).toBe(false);
  });

  it("supports precomputed dayKey, dayStartMs/dayEndMs, and batch cacheKey without invalidating mid-day", () => {
    const day1Morning = new Date(2026, 11, 13, 9, 0, 0).getTime();
    const day1Evening = new Date(2026, 11, 13, 23, 59, 0).getTime();
    const day2Midnight = new Date(2026, 11, 14, 0, 0, 1).getTime();

    const boundsMorning = getLocalDayBounds(day1Morning);
    const boundsEvening = getLocalDayBounds(day1Evening);
    const boundsNextDay = getLocalDayBounds(day2Midnight);

    expect(boundsMorning).toEqual(boundsEvening);
    expect(boundsNextDay.dayKey).not.toBe(boundsMorning.dayKey);
    expect(boundsNextDay.dayStartMs).toBe(boundsMorning.dayEndMs);

    const entryTs = new Date(2026, 11, 13, 8, 30, 15).getTime();
    const entry = parseLogEntry(makeEntry({ message: "INFO test", receivedAt: entryTs }));

    const batchKeyDay1 = getLogTimeCacheKey({
      startedAt: null,
      locale: "en-US",
      includeDate: false,
      dayKey: boundsMorning.dayKey,
    });

    const cached1 = getCachedFormattedLogTime(entry, {
      startedAt: null,
      locale: "en-US",
      nowMs: boundsMorning.dayStartMs,
      includeDate: false,
      dayKey: boundsMorning.dayKey,
      dayStartMs: boundsMorning.dayStartMs,
      dayEndMs: boundsMorning.dayEndMs,
      cacheKey: batchKeyDay1,
    });
    expect(cached1.short).toBe("08:30:15");

    // Passing matching dayKey (even without explicit cacheKey) hits the exact cached object.
    const cached2 = getCachedFormattedLogTime(entry, {
      startedAt: null,
      locale: "en-US",
      nowMs: day1Evening,
      includeDate: false,
      dayKey: boundsEvening.dayKey,
      dayStartMs: boundsEvening.dayStartMs,
      dayEndMs: boundsEvening.dayEndMs,
    });
    expect(cached2).toBe(cached1);

    // Midnight rollover produces a new dayKey / cacheKey and formats with the date prefix.
    const batchKeyDay2 = getLogTimeCacheKey({
      startedAt: null,
      locale: "en-US",
      includeDate: false,
      dayKey: boundsNextDay.dayKey,
    });
    const afterMidnight = getCachedFormattedLogTime(entry, {
      startedAt: null,
      locale: "en-US",
      nowMs: boundsNextDay.dayStartMs,
      includeDate: false,
      dayKey: boundsNextDay.dayKey,
      dayStartMs: boundsNextDay.dayStartMs,
      dayEndMs: boundsNextDay.dayEndMs,
      cacheKey: batchKeyDay2,
    });
    expect(afterMidnight).not.toBe(cached1);
    expect(afterMidnight.short).toBe("Dec 13 08:30:15");
  });
});
