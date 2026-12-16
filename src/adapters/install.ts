/**
 * Add to Home Screen. Chromium browsers fire `beforeinstallprompt` when the app is installable;
 * the event is kept so a button can show the browser's install dialog later. iOS has no such
 * event: Safari users install through Share, then Add to Home Screen, so the app explains that
 * instead. The listener is attached when this module loads, before the event can fire.
 */
interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
}

let deferred: InstallPromptEvent | null = null;
const listeners = new Set<() => void>();
const notify = () => {
  for (const l of listeners) l();
};

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferred = e as InstallPromptEvent;
    notify();
  });
  window.addEventListener("appinstalled", () => {
    deferred = null;
    notify();
  });
}

/** Calls `onChange` when the install prompt becomes available or goes away; returns unsubscribe. */
export function onInstallChange(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => listeners.delete(onChange);
}

export function canPromptInstall(): boolean {
  return deferred !== null;
}

/** Shows the browser's install dialog; it can be shown once per event. */
export async function promptInstall(): Promise<void> {
  const e = deferred;
  deferred = null;
  notify();
  await e?.prompt();
}

/** Running as an installed app rather than in a browser tab. */
export function isInstalled(): boolean {
  return (
    window.matchMedia?.("(display-mode: standalone)").matches === true ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

/** iPhone or iPad Safari (iPadOS reports itself as a Mac with touch). */
export function isIos(): boolean {
  const ua = navigator.userAgent;
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}
