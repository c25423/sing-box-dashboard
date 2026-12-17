import { Code, ConnectError } from "@connectrpc/connect";
import { useSyncExternalStore } from "react";

export type StreamPhase = "connecting" | "active" | "error";

export interface StreamSnapshot<T> {
  phase: StreamPhase;
  reconnecting: boolean;
  error?: string;
  errorCode?: Code;
  data: T;
}

export interface StreamContext<T> {
  signal: AbortSignal;
  update(updater: (data: T) => T): void;
  /** Updates data without transitioning the stream to active or resetting retry backoff. */
  patch(updater: (data: T) => T): void;
}

export function describeError(error: unknown): { message: string; code?: Code } {
  if (error instanceof ConnectError) {
    return { message: error.rawMessage, code: error.code };
  }
  if (error instanceof Error) {
    return { message: error.message };
  }
  return { message: String(error) };
}

export function isTerminalCode(code: Code | undefined): boolean {
  return (
    code === Code.Unimplemented ||
    code === Code.NotFound ||
    code === Code.Unauthenticated ||
    code === Code.PermissionDenied
  );
}

export class StreamStore<T> {
  private listeners = new Set<() => void>();
  private snapshot: StreamSnapshot<T>;
  private controller: AbortController | null = null;
  private skipBackoff = false;
  private wakeBackoff: (() => void) | null = null;
  private flushHandle: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private createInitial: () => T,
    private runStream: (context: StreamContext<T>) => Promise<void>,
    private resetOnReconnect = false,
  ) {
    this.snapshot = { phase: "connecting", reconnecting: false, data: createInitial() };
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    if (this.listeners.size === 1) {
      this.start();
    }
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0) {
        this.stop();
      }
    };
  };

  getSnapshot = (): StreamSnapshot<T> => this.snapshot;

  retryNow = (): void => {
    if (this.listeners.size === 0 || this.snapshot.phase === "active") {
      return;
    }
    this.skipBackoff = true;
    this.wakeBackoff?.();
  };

  reconnectNow = (): void => {
    if (this.listeners.size === 0) {
      return;
    }
    this.stop();
    this.start(true);
  };

  private setSnapshot(next: StreamSnapshot<T>) {
    this.snapshot = next;
    if (this.flushHandle === null) {
      this.flushHandle = setTimeout(() => {
        this.flushHandle = null;
        for (const listener of this.listeners) {
          listener();
        }
      });
    }
  }

  private start(reconnecting = false) {
    const controller = new AbortController();
    this.controller = controller;
    this.skipBackoff = false;
    void this.loop(controller.signal, reconnecting);
  }

  private stop() {
    this.controller?.abort();
    this.controller = null;
    this.wakeBackoff = null;
    if (this.flushHandle !== null) {
      clearTimeout(this.flushHandle);
      this.flushHandle = null;
    }
    if (this.snapshot.reconnecting) {
      this.snapshot = { ...this.snapshot, reconnecting: false };
    }
  }

  private async loop(signal: AbortSignal, initialReconnecting: boolean) {
    let attempt = 0;
    let manualReconnect = initialReconnecting;
    while (!signal.aborted) {
      const data = this.resetOnReconnect ? this.createInitial() : this.snapshot.data;
      if (this.snapshot.phase === "error") {
        this.setSnapshot({ ...this.snapshot, reconnecting: true, data });
      } else {
        this.setSnapshot({ phase: "connecting", reconnecting: manualReconnect, data });
      }
      manualReconnect = false;
      try {
        await this.runStream({
          signal,
          update: (updater) => {
            if (signal.aborted) {
              return;
            }
            attempt = 0;
            this.skipBackoff = false;
            this.setSnapshot({
              phase: "active",
              reconnecting: false,
              data: updater(this.snapshot.data),
            });
          },
          patch: (updater) => {
            if (signal.aborted) {
              return;
            }
            const next = updater(this.snapshot.data);
            if (next === this.snapshot.data) {
              return;
            }
            this.setSnapshot({
              ...this.snapshot,
              data: next,
            });
          },
        });
      } catch (error) {
        if (signal.aborted) {
          return;
        }
        const described = describeError(error);
        this.setSnapshot({
          ...this.snapshot,
          phase: "error",
          reconnecting: false,
          error: described.message,
          errorCode: described.code,
        });
        if (isTerminalCode(described.code)) {
          return;
        }
      }
      if (signal.aborted) {
        return;
      }
      if (this.snapshot.reconnecting) {
        this.setSnapshot({ ...this.snapshot, reconnecting: false });
      }
      attempt += 1;
      await this.backoff(Math.min(1000 * attempt, 5000), signal);
      if (signal.aborted) {
        return;
      }
      if (this.skipBackoff) {
        this.skipBackoff = false;
        attempt = 0;
      }
    }
  }

  private backoff(durationMs: number, signal: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      if (signal.aborted || this.skipBackoff) {
        resolve();
        return;
      }
      const finish = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", finish);
        this.wakeBackoff = null;
        resolve();
      };
      const timer = setTimeout(finish, durationMs);
      signal.addEventListener("abort", finish, { once: true });
      this.wakeBackoff = finish;
    });
  }
}

export function useStream<T>(store: StreamStore<T>): StreamSnapshot<T> {
  return useSyncExternalStore(store.subscribe, store.getSnapshot);
}
