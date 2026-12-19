import type { RepRecord } from "../core/deskRep";
import type { HighScoreTable, ineligibility, Placement } from "../core/highScores";
import { scoreSession } from "../core/score";
import type { Lang, MessageKey } from "../i18n";
import { seconds } from "./format";

/** Results screen top: this session's score, what it achieved, and the table for its setup. */
export function HighScoreBoard(props: {
  records: readonly RepRecord[];
  table: HighScoreTable | undefined;
  placement: Placement | null;
  notCounted: ReturnType<typeof ineligibility>;
  lang: Lang;
  t: (key: MessageKey) => string;
}) {
  const { t, lang, placement, table } = props;
  const score = scoreSession(props.records);
  const date = (iso: string) =>
    new Intl.DateTimeFormat(lang, { day: "numeric", month: "short" }).format(new Date(iso));
  return (
    <div class="board">
      <p class="final-score" data-stat="final-score">
        {score.total}
      </p>
      {placement?.rank === 1 && (
        <p class="celebrate" data-stat="new-high">
          {t("highScores.newHigh")}
        </p>
      )}
      {placement?.newBestTime && (
        <p class="celebrate" data-stat="new-best-time">
          {t("highScores.newBestTime")}
        </p>
      )}
      <p class="muted">
        {t("highScores.bestStreak")}: {score.bestStreak}
      </p>
      {props.notCounted && (
        <p class="muted" data-stat="not-counted">
          {t("highScores.notCounted")}: {t(`highScores.why.${props.notCounted}`)}
        </p>
      )}
      <h3>{t("highScores.title")}</h3>
      {!table || table.scores.length === 0 ? (
        <p class="muted">{t("highScores.empty")}</p>
      ) : (
        <>
          <ol class="high-scores" data-stat="high-scores">
            {table.scores.map((s, i) => (
              <li key={s.at} class={placement?.rank === i + 1 ? "hs-row mine" : "hs-row"}>
                <span class="hs-score">{s.score}</span>
                <span class="muted">
                  {s.medianMs === null ? "-" : seconds(s.medianMs, lang)} · {date(s.at)}
                </span>
              </li>
            ))}
          </ol>
          {table.bestMedianMs !== null && (
            <p class="muted">
              {t("highScores.bestTime")}: {seconds(table.bestMedianMs, lang)}
            </p>
          )}
        </>
      )}
    </div>
  );
}
