/**
 * Small per-device settings in localStorage. Storage can be unavailable (private browsing,
 * blocked site data), so reads fall back to the defaults and writes fail silently.
 */
export function loadSettings<T extends object>(key: string, defaults: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return { ...defaults };
    const stored = JSON.parse(raw) as Partial<T>;
    // Keep only known keys whose stored type matches the default's.
    const out = { ...defaults };
    for (const k of Object.keys(defaults) as (keyof T)[]) {
      if (typeof stored[k] === typeof defaults[k]) out[k] = stored[k] as T[keyof T];
    }
    return out;
  } catch {
    return { ...defaults };
  }
}

export function saveSettings<T extends object>(key: string, value: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Not persisted; the session still runs with these values.
  }
}

/** Raw JSON from localStorage for the caller to validate; null if absent or unreadable. */
export function loadJson(key: string): unknown {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? null : JSON.parse(raw);
  } catch {
    return null;
  }
}
