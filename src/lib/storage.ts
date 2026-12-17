const BROWSER_STORAGE_PREFIX = "sing-box-dashboard.";

function browserStorageKey(name: string): string {
  return `${BROWSER_STORAGE_PREFIX}${name}`;
}

export function loadStoredString(name: string): string | null {
  try {
    return localStorage.getItem(browserStorageKey(name));
  } catch {
    return null;
  }
}

export function saveStoredString(name: string, value: string): void {
  try {
    localStorage.setItem(browserStorageKey(name), value);
  } catch {
    // Ignore storage quota / private-mode errors
  }
}

export function loadStoredJson(name: string): unknown {
  try {
    const raw = localStorage.getItem(browserStorageKey(name));
    return raw === null ? null : (JSON.parse(raw) as unknown);
  } catch {
    return null;
  }
}

export function saveStoredJson(name: string, value: unknown): void {
  try {
    localStorage.setItem(browserStorageKey(name), JSON.stringify(value));
  } catch {
    // Ignore storage quota / private-mode errors
  }
}

export function removeStoredValue(name: string): void {
  try {
    localStorage.removeItem(browserStorageKey(name));
  } catch {
    // Ignore storage errors
  }
}

export function watchStoredValues(listener: () => void): () => void {
  const handleStorage = () => listener();
  window.addEventListener("storage", handleStorage);
  return () => window.removeEventListener("storage", handleStorage);
}
