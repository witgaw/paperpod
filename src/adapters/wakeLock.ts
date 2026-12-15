/** Keeps the screen on while a session runs. Missing support or a refusal is not an error. */
export async function keepScreenOn(): Promise<() => void> {
  try {
    const lock = await navigator.wakeLock?.request("screen");
    return () => {
      void lock?.release().catch(() => {});
    };
  } catch {
    return () => {};
  }
}
