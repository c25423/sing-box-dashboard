import { useCallback, useEffect, useRef, useState } from "react";

import { describeError, type StreamSnapshot } from "../api/stream";
import { loadTerminalConfig, TERMINAL_CONFIG_EVENT, type TerminalConfig } from "../lib/tailscaleSSH";
import { useLatestRef } from "./useLatest";

export const RECONNECT_GRACE_MS = 6500;

export function useStreamOutage(
  snapshot: StreamSnapshot<unknown>,
  immediate: boolean,
  graceMs = RECONNECT_GRACE_MS,
): string | null {
  const [outage, setOutage] = useState<string | null>(null);
  const lastError = useRef("");
  const timer = useRef<number | null>(null);
  const phase = snapshot.phase;
  const error = snapshot.error;
  useEffect(() => {
    const cancel = () => {
      if (timer.current !== null) {
        clearTimeout(timer.current);
        timer.current = null;
      }
    };
    if (phase === "active") {
      cancel();
      setOutage((prev) => (prev === null ? prev : null));
    } else if (phase === "error") {
      lastError.current = error ?? "";
      if (immediate) {
        cancel();
      } else if (outage !== null) {
        cancel();
        setOutage(lastError.current);
      } else if (timer.current === null) {
        timer.current = window.setTimeout(() => {
          timer.current = null;
          setOutage(lastError.current);
        }, graceMs);
      }
    }
  }, [phase, error, immediate, graceMs, outage]);
  useEffect(() => {
    const pending = timer;
    return () => {
      if (pending.current !== null) {
        clearTimeout(pending.current);
        pending.current = null;
      }
    };
  }, []);
  return phase === "error" && immediate ? (error ?? "") : outage;
}

export function usePendingValue<T>(serverValue: T): [T, (pending: T | null) => void] {
  const [pending, setPending] = useState<T | null>(null);
  if (pending !== null && serverValue === pending) {
    setPending(null);
  }
  return [pending ?? serverValue, setPending];
}

// Failures are ignored: daemons predating the method reject with Unimplemented.
export function useUnaryOnce<T>(call: () => Promise<T>, enabled = true): T | null {
  const [value, setValue] = useState<T | null>(null);
  const callRef = useLatestRef(call);
  useEffect(() => {
    if (!enabled || value !== null) {
      return;
    }
    let stale = false;
    callRef.current().then(
      (result) => {
        if (!stale) {
          setValue(() => result);
        }
      },
      () => {},
    );
    return () => {
      stale = true;
    };
  }, [enabled, value, callRef]);
  return value;
}

export function useTick(intervalMs = 1000, enabled = true): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!enabled) {
      return;
    }
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(timer);
  }, [intervalMs, enabled]);
  return now;
}

export function useStreamingAction(): {
  running: boolean;
  error: string;
  reportError: (message: string) => void;
  start: (run: (signal: AbortSignal) => Promise<void>) => void;
  stop: () => void;
} {
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");
  const controllerRef = useRef<AbortController | null>(null);

  useEffect(() => () => controllerRef.current?.abort(), []);

  const start = (run: (signal: AbortSignal) => Promise<void>) => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setRunning(true);
    setError("");
    void run(controller.signal)
      .catch((streamError: unknown) => {
        if (controllerRef.current === controller && !controller.signal.aborted) {
          setError(describeError(streamError).message);
        }
      })
      .finally(() => {
        if (controllerRef.current === controller) {
          setRunning(false);
        }
      });
  };

  const stop = useCallback(() => {
    controllerRef.current?.abort();
    controllerRef.current = null;
    setRunning(false);
  }, []);

  return { running, error, reportError: setError, start, stop };
}

export function useKeyboardInset(): number {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) {
      return;
    }
    const update = () => {
      const height = Math.max(0, window.innerHeight - viewport.height);
      setInset(height > 1 ? Math.round(height) : 0);
    };
    const frame = requestAnimationFrame(update);
    viewport.addEventListener("resize", update);
    return () => {
      cancelAnimationFrame(frame);
      viewport.removeEventListener("resize", update);
    };
  }, []);
  return inset;
}

export function useTerminalConfig(): TerminalConfig {
  const [config, setConfig] = useState<TerminalConfig>(loadTerminalConfig);
  useEffect(() => {
    const update = () => setConfig(loadTerminalConfig());
    window.addEventListener("storage", update);
    window.addEventListener(TERMINAL_CONFIG_EVENT, update);
    return () => {
      window.removeEventListener("storage", update);
      window.removeEventListener(TERMINAL_CONFIG_EVENT, update);
    };
  }, []);
  return config;
}
