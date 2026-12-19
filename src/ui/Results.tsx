import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { exportJson } from "../adapters/exportFile";
import type { RepRecord } from "../core/deskRep";
import { isDiscarded, summarise } from "../core/session";
import type { Trace } from "../core/trace";
import type { Lang, MessageKey } from "../i18n";
import { percent, seconds } from "./format";

interface Props {
  records: readonly RepRecord[];
  trace: Trace | null;
  lang: Lang;
  t: (key: MessageKey) => string;
  onAgain: () => void;
  /** Shown above the statistics, e.g. the score. */
  top?: ComponentChildren;
}

const targetLabel = (t: Props["t"], id: string | null) =>
  id === null ? "-" : t(`target.${id}` as MessageKey);

function outcomeLabel(t: Props["t"], r: RepRecord): string {
  if ((r.outcome === "hit" || r.outcome === "wrong") && r.correctedMs === null) {
    return `${t(`outcome.${r.outcome}`)} (${t("outcome.noTime")})`;
  }
  return t(`outcome.${r.outcome}`);
}

export function Results({ records, trace, lang, t, onAgain, top }: Props) {
  const [exported, setExported] = useState(false);
  const s = summarise(records);
  const time = (ms: number | null) => (ms === null ? t("results.none") : seconds(ms, lang));
  const byTarget = [...new Set(records.map((r) => r.calledTargetId))].sort().map((id) => {
    const reps = records.filter((r) => r.calledTargetId === id && !isDiscarded(r));
    return { id, s: summarise(reps) };
  });

  async function exportTrace() {
    if (!trace) return;
    const stamp = trace.startedAt.replace(/[:.]/g, "-");
    const how = await exportJson(`paperpod-${trace.settings.profile}-${stamp}.json`, trace);
    setExported(how !== "cancelled");
  }

  return (
    <section class="results">
      <h2>{t("results.title")}</h2>
      {top}
      <dl class="stats big">
        <div>
          <dt>{t("results.median")}</dt>
          <dd data-stat="median">{time(s.medianMs)}</dd>
        </div>
        <div>
          <dt>{t("results.best")}</dt>
          <dd data-stat="best">{time(s.bestMs)}</dd>
        </div>
        <div>
          <dt>{t("results.accuracy")}</dt>
          <dd data-stat="accuracy">{s.accuracy === null ? "-" : percent(s.accuracy, lang)}</dd>
        </div>
        <div>
          <dt>{t("results.judged")}</dt>
          <dd data-stat="judged">{s.hits + s.wrong + s.timeouts}</dd>
        </div>
        <div>
          <dt>{t("results.discarded")}</dt>
          <dd data-stat="discarded">{s.falseStarts + s.tooEarly}</dd>
        </div>
      </dl>

      <div class="actions">
        <button type="button" onClick={onAgain}>
          {t("results.again")}
        </button>
        <button type="button" class="secondary" onClick={exportTrace} disabled={!trace}>
          {exported ? t("results.exported") : t("results.export")}
        </button>
      </div>

      {byTarget.length > 0 && (
        <>
          <h3>{t("results.byTarget")}</h3>
          <table>
            <thead>
              <tr>
                <th>{t("results.cue")}</th>
                <th>{t("results.median")}</th>
                <th>{t("results.accuracy")}</th>
              </tr>
            </thead>
            <tbody>
              {byTarget.map(({ id, s: ts }) => (
                <tr key={id}>
                  <td>{targetLabel(t, id)}</td>
                  <td>{time(ts.medianMs)}</td>
                  <td>{ts.accuracy === null ? "-" : percent(ts.accuracy, lang)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      {records.length > 0 && (
        <>
          <h3>{t("results.all")}</h3>
          <table data-stat="reps">
            <thead>
              <tr>
                <th>#</th>
                <th>{t("results.cue")}</th>
                <th>{t("results.touched")}</th>
                <th>{t("results.time")}</th>
                <th>{t("results.outcome")}</th>
              </tr>
            </thead>
            <tbody>
              {records.map((r, i) => (
                <tr key={`${i}-${r.t0}`} class={r.outcome}>
                  <td>{i + 1}</td>
                  <td>{targetLabel(t, r.calledTargetId)}</td>
                  <td>{targetLabel(t, r.touchedTargetId)}</td>
                  <td>{time(r.correctedMs)}</td>
                  <td>{outcomeLabel(t, r)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </section>
  );
}
