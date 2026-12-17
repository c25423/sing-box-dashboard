import { Code, ConnectError } from "@connectrpc/connect";
import { useSyncExternalStore } from "react";

import { describeError } from "../api/stream";

let queue: string[] = [];
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function isAbortOrCanceledError(error: unknown): boolean {
  if (error instanceof ConnectError && error.code === Code.Canceled) {
    return true;
  }
  if (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    (error as { name?: unknown }).name === "AbortError"
  ) {
    return true;
  }
  return false;
}

export function showError(error: unknown) {
  if (isAbortOrCanceledError(error)) {
    return;
  }
  const message = describeError(error).message;
  if (queue.includes(message)) {
    return;
  }
  queue = [...queue, message];
  emit();
}

export function dismissError() {
  queue = queue.slice(1);
  emit();
}

export function clearErrors() {
  if (queue.length === 0) {
    return;
  }
  queue = [];
  emit();
}

export function useCurrentError(): string | null {
  return useSyncExternalStore(subscribe, () => queue[0] ?? null);
}
