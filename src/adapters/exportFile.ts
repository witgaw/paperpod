/**
 * Hands a JSON file to the user: the share sheet where it can share files (phones), otherwise
 * a download. Returns which one happened, or "cancelled" if the share sheet was dismissed.
 */
export async function exportJson(
  name: string,
  data: unknown,
): Promise<"shared" | "downloaded" | "cancelled"> {
  const blob = new Blob([JSON.stringify(data)], { type: "application/json" });
  const file = new File([blob], name, { type: "application/json" });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: name });
      return "shared";
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return "cancelled";
      // Fall through to a download if sharing failed for another reason.
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return "downloaded";
}
