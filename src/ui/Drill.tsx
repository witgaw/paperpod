import type { ComponentChildren, RefObject } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { type FrameClock, type FrameLoop, startFrameLoop } from "../adapters/frameLoop";
import { createLandmarker, type Landmarker } from "../adapters/handLandmarker";
import { type MediaStreams, openMedia, stopMedia } from "../adapters/media";
import { type Microphone, startMicrophone, unlockAudio } from "../adapters/microphone";
import { testHooks } from "../adapters/testHooks";
import { keepScreenOn } from "../adapters/wakeLock";
import type { RepRecord } from "../core/deskRep";
import { isDiscarded } from "../core/session";
import type { SessionEffect, SessionRunner } from "../core/sessionRunner";
import type { Trace, TraceOnset } from "../core/trace";
import type { Lang, MessageKey } from "../i18n";
import { seconds } from "./format";

export type DrillPhase = "setup" | "starting" | "running" | "results";

export interface DrillHooks {
  /** Builds the session once the first frame is in and the frame clock is known. */
  createSession(args: {
    video: HTMLVideoElement;
    clock: FrameClock;
    mic: Microphone | null;
    seed: number;
  }): SessionRunner;
  /** Draws the cue straight into the DOM (not through a render), so t0 is the paint frame. */
  showCue(targetId: string): void;
  hideCue(): void;
  /** Lock the screen to this orientation where the browser allows it (Android, fullscreen). */
  orientation?: "landscape" | "portrait";
}

interface Running {
  media: MediaStreams;
  landmarker: Landmarker;
  loop: FrameLoop;
  mic: Microphone | null;
  raf: number;
  releaseWakeLock: () => void;
  session: SessionRunner | null;
}

/**
 * The machinery every drill screen shares: start camera, microphone and hand model from the
 * Start tap, run the session on frames, onsets and animation frames, show cues, collect
 * results, and tear everything down on Stop or at the end.
 */
export function useDrill(hooks: DrillHooks) {
  const [phase, setPhase] = useState<DrillPhase>("setup");
  const [error, setError] = useState("");
  const [prompt, setPrompt] = useState<"waiting" | "ready" | null>(null);
  const [handsSeen, setHandsSeen] = useState(0);
  const [feedback, setFeedback] = useState<RepRecord | null>(null);
  const [records, setRecords] = useState<RepRecord[]>([]);
  const [micOn, setMicOn] = useState(true);
  const [trace, setTrace] = useState<Trace | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const running = useRef<Running | null>(null);
  /** Bumped by Stop; a start still awaiting the camera or microphone sees it and gives up. */
  const startGeneration = useRef(0);
  const latest = useRef(hooks);
  latest.current = hooks;

  useEffect(() => () => teardown(), []);

  function apply(effects: SessionEffect[]) {
    const r = running.current;
    for (const e of effects) {
      switch (e.type) {
        case "waitingForHands":
          // The last result stays on screen while the player resets, until the next cue.
          latest.current.hideCue();
          setPrompt("waiting");
          break;
        case "armed":
          setPrompt("ready");
          break;
        case "showCue":
          setPrompt(null);
          setFeedback(null);
          latest.current.showCue(e.targetId);
          // The rAF timestamp of the frame that paints the cue is t0.
          requestAnimationFrame((ts) => {
            const session = running.current?.session;
            if (session) apply(session.cueShown(ts));
          });
          break;
        case "result":
          latest.current.hideCue();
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
    latest.current.hideCue();
    if (!r) return;
    cancelAnimationFrame(r.raf);
    r.loop.stop();
    r.landmarker.close();
    void r.mic?.close();
    stopMedia(r.media);
    r.releaseWakeLock();
    try {
      screen.orientation?.unlock?.();
    } catch {
      // Not locked, or not supported.
    }
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
  }

  /** Call from the Start tap's handler. */
  async function start() {
    setError("");
    setRecords([]);
    setFeedback(null);
    setTrace(null);
    setPhase("starting");
    // Fullscreen and audio must be started inside the tap's handler, before any await.
    const orientation = hooks.orientation;
    void document.documentElement
      .requestFullscreen?.()
      .then(() => {
        // iOS has no orientation lock; the screen shows a "rotate" hint instead.
        const lockable = screen.orientation as ScreenOrientation & {
          lock?: (o: string) => Promise<void>;
        };
        if (orientation) return lockable.lock?.(orientation);
      })
      .catch(() => {});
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
      // Scripted test onsets replace the microphone, whose fake device beeps on its own.
      const scripted = testHooks()?.onsets !== undefined;
      mic = media.audio && !scripted ? await startMicrophone(media.audio, onOnset, audio) : null;
      if (!mic) void audio.close().catch(() => {});
      if (cancelled()) return abandon();
      setMicOn(mic !== null || scripted);
      testHooks()?.onsets?.((t, energyRatio = 100) =>
        onOnset({ t, energyRatio, flux: 2, floor: 1e-6, verdict: "accepted" }),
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
        if (!r.session) {
          r.session = latest.current.createSession({ video, clock: info.clock, mic, seed });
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
      setPrompt("waiting");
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

  return {
    phase,
    setPhase,
    error,
    prompt,
    handsSeen,
    feedback,
    records,
    micOn,
    trace,
    videoRef,
    start,
    stop,
  };
}

export type Drill = ReturnType<typeof useDrill>;

export function NumberField(props: {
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

/**
 * The full-screen drill: the profile's cue layer as children, with the shared rep counter,
 * Stop button, prompt or feedback, microphone warning, hand count and a small preview.
 */
export function DrillScreen(props: {
  drill: Drill;
  reps: number;
  waitingText: string;
  t: (key: MessageKey) => string;
  lang: Lang;
  children: ComponentChildren;
}) {
  const { drill, reps, t, lang } = props;
  const judged = drill.records.filter((r) => !isDiscarded(r)).length;
  const fb = drill.feedback;
  return (
    <div class={drill.phase === "running" || drill.phase === "starting" ? "drill" : "drill hidden"}>
      {props.children}
      <div class="hud">
        <span data-stat="rep">
          {t("laptop.rep")} {Math.min(judged + 1, reps)} / {reps}
        </span>
        <button type="button" class="secondary" onClick={drill.stop}>
          {t("laptop.stop")}
        </button>
      </div>
      <div class="message" data-stat="message">
        {fb ? (
          <span class={`feedback ${fb.outcome}`}>
            {fb.correctedMs !== null && !isDiscarded(fb)
              ? `${seconds(fb.correctedMs, lang)}${fb.outcome === "wrong" ? ` - ${t("outcome.wrong")}` : ""}`
              : t(
                  fb.correctedMs === null && (fb.outcome === "hit" || fb.outcome === "wrong")
                    ? "outcome.noTime"
                    : `outcome.${fb.outcome}`,
                )}
          </span>
        ) : null}
        {drill.prompt === "waiting" ? (
          <span class={fb ? "prompt small" : "prompt"}>{props.waitingText}</span>
        ) : drill.prompt === "ready" && !fb ? (
          <span class="ready">{t("laptop.ready")}</span>
        ) : null}
      </div>
      <div class="footer">
        {!drill.micOn && <span class="warn">{t("laptop.noMic")}</span>}
        <span data-stat="hands">
          {t("laptop.hands")}: {drill.handsSeen}
        </span>
        <video ref={drill.videoRef as RefObject<HTMLVideoElement>} class="mini" playsInline muted />
      </div>
    </div>
  );
}
