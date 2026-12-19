import { useEffect, useRef, useState } from "preact/hooks";
import type { RepRecord } from "../core/deskRep";
import { scoreSession } from "../core/score";
import type { MessageKey } from "../i18n";

interface Bubble {
  id: number;
  points: number;
  multiplier: number;
}

/** Time for a points bubble to reach the score; the total counts up after it lands. */
const FLIGHT_MS = 700;
const COUNT_MS = 400;

/**
 * Score during the drill: each result launches a points bubble that flies into the total,
 * which then counts up; a streak badge grows with every correct hit in a row and shakes when
 * the streak breaks.
 */
export function ScoreHud(props: { records: readonly RepRecord[]; t: (key: MessageKey) => string }) {
  const { t } = props;
  const score = scoreSession(props.records);
  const [shown, setShown] = useState(score.total);
  const [bubbles, setBubbles] = useState<Bubble[]>([]);
  const [broken, setBroken] = useState(false);
  const seen = useRef(props.records.length);
  const lastStreak = useRef(score.streak);
  const shownRef = useRef(shown);
  shownRef.current = shown;

  useEffect(() => {
    const n = props.records.length;
    if (n < seen.current) {
      // A new session: start again from zero without animating.
      seen.current = n;
      lastStreak.current = score.streak;
      setBubbles([]);
      setShown(score.total);
      return;
    }
    if (n === seen.current) return;
    seen.current = n;
    const rep = score.reps[n - 1];
    if (!rep) return;
    const id = n;
    setBubbles((bs) => [...bs, { id, ...rep }]);
    const timers: number[] = [];
    timers.push(
      window.setTimeout(() => setBubbles((bs) => bs.filter((b) => b.id !== id)), FLIGHT_MS + 300),
    );
    if (lastStreak.current >= 2 && score.streak === 0) {
      setBroken(true);
      timers.push(window.setTimeout(() => setBroken(false), 1200));
    }
    lastStreak.current = score.streak;

    // Count the total up (or down) once the bubble lands.
    const target = score.total;
    let raf = 0;
    timers.push(
      window.setTimeout(() => {
        const from = shownRef.current;
        const start = performance.now();
        const step = (now: number) => {
          const k = Math.min(1, (now - start) / COUNT_MS);
          setShown(Math.round(from + (target - from) * k));
          if (k < 1) raf = requestAnimationFrame(step);
        };
        raf = requestAnimationFrame(step);
      }, FLIGHT_MS),
    );
    return () => {
      for (const id of timers) clearTimeout(id);
      cancelAnimationFrame(raf);
      setShown(target);
    };
  }, [props.records.length]);

  return (
    <>
      <div class="score" data-stat="score" data-total={score.total}>
        <span class="score-label">{t("score.label")}</span>
        <span class="score-value" key={shown === score.total ? "done" : "counting"}>
          {shown}
        </span>
      </div>
      <div
        class={`streak${score.streak >= 2 ? " on" : ""}${broken ? " broken" : ""}`}
        data-stat="streak"
      >
        {broken ? (
          t("score.streakLost")
        ) : score.streak >= 2 ? (
          <>
            {t("score.streak")} {score.streak}
          </>
        ) : null}
      </div>
      {bubbles.map((b) => (
        <div
          key={b.id}
          class={`bubble ${b.points > 0 ? "plus" : b.points < 0 ? "minus" : "zero"}`}
          data-stat="bubble"
        >
          {b.points > 0 ? `+${b.points}` : b.points}
          {b.multiplier > 1 && <span class="mult">×{b.multiplier.toFixed(1)}</span>}
        </div>
      ))}
    </>
  );
}
