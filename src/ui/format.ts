import type { Lang } from "../i18n";

/** Milliseconds as seconds with two decimals, in the locale's number format ("0,42 s" in Polish). */
export function seconds(ms: number, lang: Lang): string {
  const n = new Intl.NumberFormat(lang, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${n.format(ms / 1000)} s`;
}

export function percent(fraction: number, lang: Lang): string {
  return new Intl.NumberFormat(lang, { style: "percent", maximumFractionDigits: 0 }).format(
    fraction,
  );
}
