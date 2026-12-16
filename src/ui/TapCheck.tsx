import { useEffect, useRef, useState } from "preact/hooks";
import { openMicrophone } from "../adapters/media";
import { type Microphone, startMicrophone, unlockAudio } from "../adapters/microphone";
import { testHooks } from "../adapters/testHooks";
import { tapThreshold } from "../core/sensitivity";
import type { TraceOnset } from "../core/trace";
import type { MessageKey } from "../i18n";

interface Listening {
  stream: MediaStream | null;
  mic: Microphone | null;
}

/**
 * Setup step: the player hits each spot once, as hard as in the drill, and sounds much quieter
 * than those hits are ignored in later sessions (`src/core/sensitivity.ts`). `threshold` is the
 * saved energy ratio threshold, 0 when no check was done.
 */
export function TapCheck(props: {
  t: (key: MessageKey) => string;
  threshold: number;
  onChange: (threshold: number) => void;
  /** Told when the check starts and stops listening; the drill must not start meanwhile. */
  onListening?: (listening: boolean) => void;
}) {
  const { t } = props;
  const [listening, setListening] = useState(false);
  const [hits, setHits] = useState<TraceOnset[]>([]);
  const [error, setError] = useState("");
  const active = useRef<Listening | null>(null);
  const report = useRef(props.onListening);
  report.current = props.onListening;
  /** Bumped on every start and stop; a start still awaiting the microphone sees it and gives up. */
  const generation = useRef(0);

  useEffect(() => () => stop(), []);

  function stop() {
    generation.current++;
    const a = active.current;
    active.current = null;
    setListening(false);
    report.current?.(false);
    if (!a) return;
    void a.mic?.close();
    for (const track of a.stream?.getTracks() ?? []) track.stop();
  }

  async function start() {
    setError("");
    setHits([]);
    setListening(true);
    report.current?.(true);
    const gen = ++generation.current;
    const onOnset = (o: TraceOnset) => {
      if (o.verdict === "accepted" && generation.current === gen) setHits((hs) => [...hs, o]);
    };
    const hooks = testHooks();
    if (hooks?.onsets) {
      active.current = { stream: null, mic: null };
      hooks.onsets((at, energyRatio = 100) =>
        onOnset({ t: at, energyRatio, flux: 2, floor: 1e-6, verdict: "accepted" }),
      );
      return;
    }
    // The audio context must start inside the tap's handler, before any await.
    const ctx = unlockAudio();
    let stream: MediaStream | null = null;
    try {
      stream = await openMicrophone();
      const mic = await startMicrophone(stream, onOnset, ctx);
      if (gen !== generation.current) {
        void mic.close();
        for (const track of stream.getTracks()) track.stop();
        return;
      }
      active.current = { stream, mic };
    } catch (e) {
      void ctx.close().catch(() => {});
      for (const track of stream?.getTracks() ?? []) track.stop();
      if (gen !== generation.current) return;
      setListening(false);
      report.current?.(false);
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  const found = tapThreshold(hits);
  return (
    <fieldset class="tap-check">
      <legend>{t("tapCheck.title")}</legend>
      {!listening ? (
        <>
          <p data-stat="tap-threshold">
            {props.threshold > 0
              ? t("tapCheck.set").replace("{n}", String(Math.round(props.threshold)))
              : t("tapCheck.none")}
          </p>
          <button type="button" class="secondary" onClick={() => void start()}>
            {t("tapCheck.start")}
          </button>
          {props.threshold > 0 && (
            <button type="button" class="secondary" onClick={() => props.onChange(0)}>
              {t("tapCheck.clear")}
            </button>
          )}
          {error && (
            <p class="error" role="alert">
              {t("laptop.error")}: {error}
            </p>
          )}
        </>
      ) : (
        <>
          <p>{t("tapCheck.howto")}</p>
          <ol class="tap-hits" data-stat="tap-hits">
            {hits.map((h) => (
              <li key={h.t} class="tap-hit">
                <span
                  class="tap-bar"
                  style={{ width: `${Math.min(100, 20 * Math.log10(h.energyRatio))}%` }}
                />
                {Math.round(h.energyRatio)}
              </li>
            ))}
          </ol>
          {found !== null && (
            <p>{t("tapCheck.preview").replace("{n}", String(Math.round(found)))}</p>
          )}
          <button
            type="button"
            disabled={found === null}
            onClick={() => {
              if (found !== null) props.onChange(found);
              stop();
            }}
          >
            {t("tapCheck.save")}
          </button>
          <button type="button" class="secondary" onClick={stop}>
            {t("tapCheck.cancel")}
          </button>
        </>
      )}
    </fieldset>
  );
}
