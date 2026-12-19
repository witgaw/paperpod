import { useEffect, useRef, useState } from "preact/hooks";
import { loadJson, loadSettings, saveSettings } from "../adapters/storage";
import {
  type HighScores,
  ineligibility,
  type Placement,
  parseHighScores,
  placeScore,
  tableKey,
} from "../core/highScores";
import { parseLaptopTargetId } from "../core/laptopRep";
import { LaptopSession } from "../core/laptopSession";
import { scoreSession } from "../core/score";
import { summarise } from "../core/session";
import { TRACE_VERSION } from "../core/trace";
import type { Lang, MessageKey } from "../i18n";
import { DrillScreen, NumberField, useDrill } from "./Drill";
import { HighScoreBoard } from "./HighScoreBoard";
import { Results } from "./Results";
import { ScoreHud } from "./ScoreHud";
import { TapCheck } from "./TapCheck";

interface Settings {
  reps: number;
  targetSet: "simple" | "cross";
  delayMinS: number;
  delayMaxS: number;
  timeoutS: number;
  visualOffsetMs: number;
  visionOffsetMs: number;
  /** Energy ratio threshold from the tap check; 0 when no check was done. */
  tapThreshold: number;
}

const DEFAULTS: Settings = {
  reps: 20,
  targetSet: "simple",
  delayMinS: 1,
  delayMaxS: 2.5,
  timeoutS: 2,
  visualOffsetMs: 0,
  visionOffsetMs: 0,
  tapThreshold: 0,
};
// v2: quicker default pacing; settings saved under the old key are left behind.
const SETTINGS_KEY = "paperpod.laptop.settings.v2";
const PAUSE_MS = 600;
const HIGH_SCORES_KEY = "paperpod.laptop.highscores";

type NumericKey = Exclude<keyof Settings, "targetSet">;

/** Laptop mode: setup, the full-screen drill, then results. */
export function Laptop({ t, lang }: { t: (key: MessageKey) => string; lang: Lang }) {
  const [settings, setSettings] = useState<Settings>(() => loadSettings(SETTINGS_KEY, DEFAULTS));
  const cueRef = useRef<HTMLDivElement>(null);
  const [checking, setChecking] = useState(false);
  const [highScores, setHighScores] = useState<HighScores>(() =>
    parseHighScores(loadJson(HIGH_SCORES_KEY)),
  );
  const [placement, setPlacement] = useState<Placement | null>(null);
  /** Settings the last session ran with; the results judge eligibility against these. */
  const [ran, setRan] = useState<Settings>(settings);
  /** The session (by start time) already entered into the high scores. */
  const recorded = useRef<string | null>(null);

  const drill = useDrill({
    showCue(targetId) {
      const el = cueRef.current;
      if (!el) return;
      const { hand, side } = parseLaptopTargetId(targetId);
      el.textContent = side === "left" ? "←" : "→";
      el.className = `cue visible over-${hand}`;
      document.body.dataset.cue = targetId;
    },
    hideCue() {
      if (cueRef.current) cueRef.current.className = "cue";
      delete document.body.dataset.cue;
    },
    createSession({ video, clock, mic, seed }) {
      const minEnergyRatio = settings.tapThreshold > 0 ? settings.tapThreshold : undefined;
      return new LaptopSession(
        {
          reps: settings.reps,
          targetSet: settings.targetSet,
          delayMinMs: settings.delayMinS * 1000,
          delayMaxMs: settings.delayMaxS * 1000,
          timeoutMs: settings.timeoutS * 1000,
          visionOffsetMs: settings.visionOffsetMs,
          visualOffsetMs: settings.visualOffsetMs,
          pauseMs: PAUSE_MS,
          seed,
          aspect: video.videoWidth / video.videoHeight,
          minEnergyRatio,
        },
        {
          version: TRACE_VERSION,
          startedAt: new Date().toISOString(),
          app: { commit: __APP_COMMIT__ },
          device: { userAgent: navigator.userAgent },
          settings: {
            profile: "laptop",
            mode: "random",
            targetSet: settings.targetSet,
            seed,
            reps: settings.reps,
            delayMinMs: settings.delayMinS * 1000,
            delayMaxMs: settings.delayMaxS * 1000,
            timeoutMs: settings.timeoutS * 1000,
            cueType: "visual",
            visionOffsetMs: settings.visionOffsetMs,
            visualOffsetMs: settings.visualOffsetMs,
            minEnergyRatio,
          },
          camera: { width: video.videoWidth, height: video.videoHeight, facing: "user", clock },
          audio: mic ? { sampleRate: mic.sampleRate } : null,
          zones: [],
        },
      );
    },
  });

  const set = <K extends keyof Settings>(key: K, value: Settings[K]) =>
    setSettings((s) => ({ ...s, [key]: value }));

  function start() {
    // A reversed delay range is taken to mean the same range.
    if (settings.delayMinS > settings.delayMaxS) {
      const { delayMinS, delayMaxS } = settings;
      settings.delayMinS = delayMaxS;
      settings.delayMaxS = delayMinS;
      setSettings({ ...settings });
    }
    saveSettings(SETTINGS_KEY, settings);
    setRan({ ...settings });
    setPlacement(null);
    void drill.start();
  }

  const notCounted = ineligibility(drill.records, {
    reps: ran.reps,
    timeoutMs: ran.timeoutS * 1000,
  });
  const key = tableKey(ran.targetSet, ran.reps);

  // Enter a finished session into the high scores once.
  useEffect(() => {
    const trace = drill.trace;
    if (drill.phase !== "results" || !trace || recorded.current === trace.startedAt) return;
    recorded.current = trace.startedAt;
    if (notCounted) return;
    const p = placeScore(highScores, key, {
      score: scoreSession(drill.records).total,
      medianMs: summarise(drill.records).medianMs,
      at: trace.startedAt,
    });
    saveSettings(HIGH_SCORES_KEY, p.scores);
    setHighScores(p.scores);
    setPlacement(p);
  }, [drill.phase, drill.trace]);

  const field = (key: NumericKey, label: MessageKey, step: number, min: number, max: number) => (
    <NumberField
      label={t(label)}
      value={settings[key]}
      step={step}
      min={min}
      max={max}
      onChange={(v) => set(key, v)}
    />
  );

  return (
    <section class="laptop">
      {(drill.phase === "setup" || drill.phase === "starting") && (
        <form
          class="setup"
          onSubmit={(e) => {
            e.preventDefault();
            start();
          }}
        >
          <p>{t("laptop.howto")}</p>
          <fieldset>
            <legend>{t("laptop.set")}</legend>
            {(["simple", "cross"] as const).map((v) => (
              <label key={v} class="choice">
                <input
                  type="radio"
                  name="set"
                  checked={settings.targetSet === v}
                  onChange={() => set("targetSet", v)}
                />{" "}
                {t(`laptop.set.${v}`)}
              </label>
            ))}
          </fieldset>
          {field("reps", "laptop.reps", 1, 1, 100)}
          <TapCheck
            t={t}
            onListening={setChecking}
            threshold={settings.tapThreshold}
            onChange={(v) => {
              const next = { ...settings, tapThreshold: v };
              setSettings(next);
              saveSettings(SETTINGS_KEY, next);
            }}
          />
          <details>
            <summary>{t("laptop.advanced")}</summary>
            {field("delayMinS", "laptop.delayMin", 0.1, 0.5, 10)}
            {field("delayMaxS", "laptop.delayMax", 0.1, 0.5, 10)}
            {field("timeoutS", "laptop.timeout", 0.5, 1, 10)}
            {field("visualOffsetMs", "laptop.visualOffset", 1, -200, 200)}
            {field("visionOffsetMs", "laptop.visionOffset", 1, -200, 200)}
          </details>
          <button type="submit" disabled={drill.phase === "starting" || checking}>
            {drill.phase === "starting" ? t("laptop.starting") : t("laptop.start")}
          </button>
          {drill.error && (
            <p class="error" role="alert">
              {t("laptop.error")}: {drill.error}
            </p>
          )}
        </form>
      )}

      <DrillScreen
        drill={drill}
        reps={settings.reps}
        waitingText={t("laptop.raiseHands")}
        t={t}
        lang={lang}
      >
        <div class="half left" />
        <div class="half right" />
        <div ref={cueRef} class="cue" aria-live="assertive" />
        <ScoreHud records={drill.records} t={t} />
      </DrillScreen>

      {drill.phase === "results" && (
        <Results
          records={drill.records}
          trace={drill.trace}
          lang={lang}
          t={t}
          onAgain={() => drill.setPhase("setup")}
          top={
            <HighScoreBoard
              records={drill.records}
              table={highScores[key]}
              placement={placement}
              notCounted={notCounted}
              lang={lang}
              t={t}
            />
          }
        />
      )}
    </section>
  );
}
