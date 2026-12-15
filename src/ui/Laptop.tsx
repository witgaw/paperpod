import { useEffect, useRef, useState } from "preact/hooks";
import { type FrameClock, type FrameLoop, startFrameLoop } from "../adapters/frameLoop";
import { createLandmarker, type Landmarker } from "../adapters/handLandmarker";
import { type MediaStreams, openMedia, stopMedia } from "../adapters/media";
import { type Microphone, startMicrophone, unlockAudio } from "../adapters/microphone";
import { loadSettings, saveSettings } from "../adapters/storage";
import { testHooks } from "../adapters/testHooks";
import { keepScreenOn } from "../adapters/wakeLock";
import type { RepRecord } from "../core/deskRep";
import { parseLaptopTargetId } from "../core/laptopRep";
import { LaptopSession } from "../core/laptopSession";
import { isDiscarded } from "../core/session";
import type { SessionEffect } from "../core/sessionRunner";
import { TRACE_VERSION, type Trace, type TraceHeader, type TraceOnset } from "../core/trace";
import type { Lang, MessageKey } from "../i18n";
import { seconds } from "./format";
import { Results } from "./Results";

interface Settings {
  reps: number;
  targetSet: "simple" | "cross";
  delayMinS: number;
  delayMaxS: number;
  timeoutS: number;
  visualOffsetMs: number;
  visionOffsetMs: number;
}

const DEFAULTS: Settings = {
  reps: 20,
  targetSet: "simple",
  delayMinS: 1.5,
  delayMaxS: 4,
  timeoutS: 3,
  visualOffsetMs: 0,
  visionOffsetMs: 0,
};
const SETTINGS_KEY = "paperpod.laptop.settings";
const PAUSE_MS = 1200;

interface Running {
  media: MediaStreams;
  landmarker: Landmarker;
  loop: FrameLoop;
  mic: Microphone | null;
  raf: number;
  releaseWakeLock: () => void;
  session: LaptopSession | null;
}

type Phase = "setup" | "starting" | "running" | "results";
type NumericKey = Exclude<keyof Settings, "targetSet">;

function NumberField(props: {
  label: string;
  value: number;
  step: number;
  min: number;
  max: number;
  onChange: (v: number) => void;
}) {
  return (
    <label>
      {props.label}{" "}
      <input
        type="number"
        inputMode="decimal"
        step={props.step}
        min={props.min}
        max={props.max}
        value={props.value}
        onChange={(e) => {
          const v = Number(e.currentTarget.value);
          if (Number.isFinite(v)) props.onChange(Math.min(props.max, Math.max(props.min, v)));
        }}
      />
    </label>
  );
}

/** Laptop mode: setup, the full-screen drill, then results. */
export function Laptop({ t, lang }: { t: (key: MessageKey) => string; lang: Lang }) {
  const [phase, setPhase] = useState<Phase>("setup");
  const [settings, setSettings] = useState<Settings>(() => loadSettings(SETTINGS_KEY, DEFAULTS));
  const [error, setError] = useState("");
  const [prompt, setPrompt] = useState<"raise" | "ready" | null>(null);
  const [handsSeen, setHandsSeen] = useState(0);
  const [feedback, setFeedback] = useState<RepRecord | null>(null);
  const [records, setRecords] = useState<RepRecord[]>([]);
  const [micOn, setMicOn] = useState(true);
  const [trace, setTrace] = useState<Trace | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const cueRef = useRef<HTMLDivElement>(null);
  const running = useRef<Running | null>(null);
  /** Bumped by Stop; a start still awaiting the camera or microphone sees it and gives up. */
  const startGeneration = useRef(0);

  useEffect(() => () => teardown(), []);

  const set = <K extends keyof Settings>(key: K, value: Settings[K]) =>
    setSettings((s) => ({ ...s, [key]: value }));

  /** The cue is drawn straight into the DOM, not through a render, so t0 is the paint frame. */
  function showCue(hand: "left" | "right", side: "left" | "right") {
    const el = cueRef.current;
    if (!el) return;
    el.textContent = side === "left" ? "←" : "→";
    el.className = `cue visible over-${hand}`;
    document.body.dataset.cue = `${hand}>${side}`;
  }

  function hideCue() {
    if (cueRef.current) cueRef.current.className = "cue";
    delete document.body.dataset.cue;
  }

  function apply(effects: SessionEffect[]) {
    const r = running.current;
    for (const e of effects) {
      switch (e.type) {
        case "waitingForHands":
          hideCue();
          setFeedback(null);
          setPrompt("raise");
          break;
        case "armed":
          setPrompt("ready");
          break;
        case "showCue":
          setPrompt(null);
          {
            const { hand, side } = parseLaptopTargetId(e.targetId);
            showCue(hand, side);
          }
          // The rAF timestamp of the frame that paints the cue is t0.
          requestAnimationFrame((ts) => {
            const session = running.current?.session;
            if (session) apply(session.cueShown(ts));
          });
          break;
        case "result":
          hideCue();
          setFeedback(e.record);
          setRecords((rs) => [...rs, e.record]);
          break;
        case "done":
          if (r?.session) setTrace(r.session.trace());
          teardown();
          setPhase("results");
          break;
      }
    }
  }

  function teardown() {
    const r = running.current;
    running.current = null;
    hideCue();
    if (!r) return;
    cancelAnimationFrame(r.raf);
    r.loop.stop();
    r.landmarker.close();
    void r.mic?.close();
    stopMedia(r.media);
    r.releaseWakeLock();
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
  }

  function header(
    clock: FrameClock,
    video: HTMLVideoElement,
    mic: Microphone | null,
    seed: number,
  ): TraceHeader {
    return {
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
      },
      camera: { width: video.videoWidth, height: video.videoHeight, facing: "user", clock },
      audio: mic ? { sampleRate: mic.sampleRate } : null,
      zones: [],
    };
  }

  async function start() {
    // A reversed delay range is taken to mean the same range.
    if (settings.delayMinS > settings.delayMaxS) {
      const fixed = { ...settings, delayMinS: settings.delayMaxS, delayMaxS: settings.delayMinS };
      setSettings(fixed);
      settings.delayMinS = fixed.delayMinS;
      settings.delayMaxS = fixed.delayMaxS;
    }
    saveSettings(SETTINGS_KEY, settings);
    setError("");
    setRecords([]);
    setFeedback(null);
    setTrace(null);
    setPhase("starting");
    // Fullscreen and audio must be started inside the tap's handler, before any await.
    void document.documentElement.requestFullscreen?.().catch(() => {});
    const audio = unlockAudio();
    let media: MediaStreams | null = null;
    let mic: Microphone | null = null;
    let releaseWakeLock = () => {};
    const generation = ++startGeneration.current;
    const cancelled = () => generation !== startGeneration.current;
    const abandon = () => {
      if (mic) void mic.close();
      else void audio.close().catch(() => {});
      if (media) stopMedia(media);
      releaseWakeLock();
    };
    try {
      releaseWakeLock = await keepScreenOn();
      if (cancelled()) return abandon();
      media = await openMedia("user");
      if (cancelled()) return abandon();
      const video = videoRef.current as HTMLVideoElement;
      video.srcObject = media.video;
      await video.play();
      if (cancelled()) return abandon();
      const seed = Math.floor(Math.random() * 2 ** 31);
      const onOnset = (o: TraceOnset) => {
        const session = running.current?.session;
        if (session) apply(session.onset(o));
      };
      mic = media.audio ? await startMicrophone(media.audio, onOnset, audio) : null;
      if (!mic) void audio.close().catch(() => {});
      if (cancelled()) return abandon();
      setMicOn(mic !== null || testHooks()?.onsets !== undefined);
      testHooks()?.onsets?.((t) =>
        onOnset({ t, energyRatio: 100, flux: 2, floor: 1e-6, verdict: "accepted" }),
      );
      const landmarker = await createLandmarker();
      if (cancelled()) {
        landmarker.close();
        return abandon();
      }
      let lastHands = -1;
      const loop = startFrameLoop(video, landmarker, true, (frame, info) => {
        const r = running.current;
        if (!r) return;
        if (frame.hands.length !== lastHands) {
          lastHands = frame.hands.length;
          setHandsSeen(lastHands);
        }
        // The session starts on the first frame, once the frame clock is known.
        if (!r.session) {
          r.session = new LaptopSession(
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
            },
            header(info.clock, video, mic, seed),
          );
          apply(r.session.start(frame.t));
        }
        apply(r.session.frame(frame));
      });
      const tick = (ts: number) => {
        const r = running.current;
        if (!r) return;
        if (r.session) apply(r.session.tick(ts));
        if (running.current) r.raf = requestAnimationFrame(tick);
      };
      running.current = {
        media,
        landmarker,
        loop,
        mic,
        raf: requestAnimationFrame(tick),
        releaseWakeLock,
        session: null,
      };
      setPrompt("raise");
      setPhase("running");
    } catch (e) {
      abandon();
      teardown();
      if (cancelled()) return;
      setError(e instanceof Error ? e.message : String(e));
      setPhase("setup");
    }
  }

  function stop() {
    const r = running.current;
    if (r?.session) apply(r.session.stop());
    else {
      startGeneration.current++;
      teardown();
      setPhase("results");
    }
  }

  const judged = records.filter((r) => !isDiscarded(r)).length;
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
      {(phase === "setup" || phase === "starting") && (
        <form
          class="setup"
          onSubmit={(e) => {
            e.preventDefault();
            void start();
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
          <details>
            <summary>{t("laptop.advanced")}</summary>
            {field("delayMinS", "laptop.delayMin", 0.1, 0.5, 10)}
            {field("delayMaxS", "laptop.delayMax", 0.1, 0.5, 10)}
            {field("timeoutS", "laptop.timeout", 0.5, 1, 10)}
            {field("visualOffsetMs", "laptop.visualOffset", 1, -200, 200)}
            {field("visionOffsetMs", "laptop.visionOffset", 1, -200, 200)}
          </details>
          <button type="submit" disabled={phase === "starting"}>
            {phase === "starting" ? t("laptop.starting") : t("laptop.start")}
          </button>
          {error && (
            <p class="error" role="alert">
              {t("laptop.error")}: {error}
            </p>
          )}
        </form>
      )}

      <div class={phase === "running" || phase === "starting" ? "drill" : "drill hidden"}>
        <div class="half left" />
        <div class="half right" />
        <div ref={cueRef} class="cue" aria-live="assertive" />
        <div class="hud">
          <span data-stat="rep">
            {t("laptop.rep")} {Math.min(judged + 1, settings.reps)} / {settings.reps}
          </span>
          <button type="button" class="secondary" onClick={stop}>
            {t("laptop.stop")}
          </button>
        </div>
        <div class="message" data-stat="message">
          {feedback ? (
            <span class={`feedback ${feedback.outcome}`}>
              {feedback.correctedMs !== null && !isDiscarded(feedback)
                ? `${seconds(feedback.correctedMs, lang)}${feedback.outcome === "wrong" ? ` - ${t("outcome.wrong")}` : ""}`
                : t(
                    feedback.correctedMs === null &&
                      (feedback.outcome === "hit" || feedback.outcome === "wrong")
                      ? "outcome.noTime"
                      : `outcome.${feedback.outcome}`,
                  )}
            </span>
          ) : prompt === "raise" ? (
            t("laptop.raiseHands")
          ) : prompt === "ready" ? (
            <span class="ready">{t("laptop.ready")}</span>
          ) : null}
        </div>
        <div class="footer">
          {!micOn && <span class="warn">{t("laptop.noMic")}</span>}
          <span data-stat="hands">
            {t("laptop.hands")}: {handsSeen}
          </span>
          <video ref={videoRef} class="mini" playsInline muted />
        </div>
      </div>

      {phase === "results" && (
        <Results
          records={records}
          trace={trace}
          lang={lang}
          t={t}
          onAgain={() => setPhase("setup")}
        />
      )}
    </section>
  );
}
