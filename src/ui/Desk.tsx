import { useRef, useState } from "preact/hooks";
import { loadSettings, saveSettings } from "../adapters/storage";
import { DeskSession } from "../core/deskSession";
import { TRACE_VERSION } from "../core/trace";
import type { Zone } from "../core/types";
import type { Lang, MessageKey } from "../i18n";
import { DeskCalibration, type DeskLayout } from "./DeskCalibration";
import { DrillScreen, NumberField, useDrill } from "./Drill";
import { Results } from "./Results";
import { TapCheck } from "./TapCheck";

interface Settings {
  reps: number;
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
  delayMinS: 1,
  delayMaxS: 2.5,
  timeoutS: 2,
  visualOffsetMs: 0,
  visionOffsetMs: 0,
  tapThreshold: 0,
};
// v2: quicker default pacing; settings saved under the old key are left behind.
const SETTINGS_KEY = "paperpod.desk.settings.v2";
const LAYOUT_KEY = "paperpod.desk.layout";
const PAUSE_MS = 600;

function loadLayout(): DeskLayout | null {
  const l = loadSettings<{ zones: Zone[]; width: number; height: number }>(LAYOUT_KEY, {
    zones: [],
    width: 0,
    height: 0,
  });
  return l.zones.length > 0 && l.width > 0 ? l : null;
}

/** Bands left to right as the player sees them, one per target, ordered by zone position. */
function bandOrder(zones: readonly Zone[]): string[] {
  return zones
    .filter((z) => z.kind === "target")
    .sort((a, b) => a.x + a.w / 2 - (b.x + b.w / 2))
    .map((z) => z.id);
}

/** Desk mode: calibrate the targets and pads, set up, run the drill, results. */
export function Desk({ t, lang }: { t: (key: MessageKey) => string; lang: Lang }) {
  const [settings, setSettings] = useState<Settings>(() => loadSettings(SETTINGS_KEY, DEFAULTS));
  const [layout, setLayout] = useState<DeskLayout | null>(loadLayout);
  const [calibrating, setCalibrating] = useState(layout === null);
  const cueRef = useRef<HTMLDivElement>(null);
  const [checking, setChecking] = useState(false);
  const bands = layout ? bandOrder(layout.zones) : [];

  const drill = useDrill({
    orientation: "landscape",
    showCue(targetId) {
      const el = cueRef.current;
      const i = bands.indexOf(targetId);
      if (!el || i < 0) return;
      el.style.left = `${(100 * i) / bands.length}%`;
      el.style.width = `${100 / bands.length}%`;
      el.className = "band-cue visible";
      document.body.dataset.cue = targetId;
    },
    hideCue() {
      if (cueRef.current) cueRef.current.className = "band-cue";
      delete document.body.dataset.cue;
    },
    createSession({ video, clock, mic, seed }) {
      const minEnergyRatio = settings.tapThreshold > 0 ? settings.tapThreshold : undefined;
      const zones = layout?.zones ?? [];
      return new DeskSession(
        {
          reps: settings.reps,
          zones,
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
            profile: "desk",
            mode: "random",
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
          zones,
        },
      );
    },
  });

  const set = <K extends keyof Settings>(key: K, value: Settings[K]) =>
    setSettings((s) => ({ ...s, [key]: value }));

  function start() {
    if (settings.delayMinS > settings.delayMaxS) {
      const { delayMinS, delayMaxS } = settings;
      settings.delayMinS = delayMaxS;
      settings.delayMaxS = delayMinS;
      setSettings({ ...settings });
    }
    saveSettings(SETTINGS_KEY, settings);
    void drill.start();
  }

  const field = (
    key: keyof Settings,
    label: MessageKey,
    step: number,
    min: number,
    max: number,
  ) => (
    <NumberField
      label={t(label)}
      value={settings[key]}
      step={step}
      min={min}
      max={max}
      onChange={(v) => set(key, v)}
    />
  );

  if (calibrating) {
    return (
      <section class="desk">
        <p>{t("desk.howto")}</p>
        <DeskCalibration
          t={t}
          initial={layout}
          onSave={(l) => {
            saveSettings(LAYOUT_KEY, l);
            setLayout(l);
            // Hit loudness depends on where the targets and the phone are: check again.
            const next = { ...settings, tapThreshold: 0 };
            setSettings(next);
            saveSettings(SETTINGS_KEY, next);
            setCalibrating(false);
          }}
        />
      </section>
    );
  }

  return (
    <section class="desk">
      {(drill.phase === "setup" || drill.phase === "starting") && (
        <form
          class="setup"
          onSubmit={(e) => {
            e.preventDefault();
            start();
          }}
        >
          <p>{t("desk.howto")}</p>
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
          <button type="button" class="secondary" onClick={() => setCalibrating(true)}>
            {t("desk.recalibrate")}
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
        waitingText={t("desk.restHands")}
        t={t}
        lang={lang}
      >
        <div class="bands">
          {bands.map((id) => (
            <div key={id} class="band" />
          ))}
        </div>
        <div ref={cueRef} class="band-cue" />
        <p class="rotate-hint">{t("desk.rotate")}</p>
      </DrillScreen>

      {drill.phase === "results" && (
        <Results
          records={drill.records}
          trace={drill.trace}
          lang={lang}
          t={t}
          onAgain={() => drill.setPhase("setup")}
        />
      )}
    </section>
  );
}
