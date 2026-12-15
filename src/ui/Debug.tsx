import { useEffect, useRef, useState } from "preact/hooks";
import { type FrameClock, type FrameLoop, startFrameLoop } from "../adapters/frameLoop";
import { createLandmarker, type Landmarker } from "../adapters/handLandmarker";
import { type MediaStreams, openMedia, stopMedia } from "../adapters/media";
import { type Microphone, startMicrophone } from "../adapters/microphone";
import { contactPoints } from "../core/geometry";
import type { TraceOnset } from "../core/trace";
import type { LandmarkFrame } from "../core/types";
import type { MessageKey } from "../i18n";

interface Stats {
  fps: number;
  hands: number;
  clock: FrameClock | null;
  delegate: string;
  camera: string;
  mic: string | null;
  micError: string | null;
  noiseDb: number | null;
  onsets: TraceOnset[];
}

interface Session {
  media: MediaStreams;
  landmarker: Landmarker;
  loop: FrameLoop;
  mic: Microphone | null;
}

const EMPTY: Stats = {
  fps: 0,
  hands: 0,
  clock: null,
  delegate: "",
  camera: "",
  mic: null,
  micError: null,
  noiseDb: null,
  onsets: [],
};

/**
 * Camera preview with hand landmarks, frame rate, frame clock and a live onset log. This is
 * the screen the device test protocol reads its first measurements from.
 */
export function Debug({ t }: { t: (key: MessageKey) => string }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const session = useRef<Session | null>(null);
  const live = useRef<Stats>({ ...EMPTY });
  const frameTimes = useRef<number[]>([]);
  const [state, setState] = useState<"idle" | "starting" | "running" | "error">("idle");
  const [error, setError] = useState("");
  const [stats, setStats] = useState<Stats>(EMPTY);

  useEffect(() => {
    if (state !== "running") return;
    const id = setInterval(() => setStats({ ...live.current }), 250);
    return () => clearInterval(id);
  }, [state]);

  useEffect(() => () => stop(), []);

  function draw(frame: LandmarkFrame) {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const { width: w, height: h } = canvas;
    ctx.clearRect(0, 0, w, h);
    for (const hand of frame.hands) {
      ctx.fillStyle = "#7fd1ff";
      for (const p of hand.landmarks) ctx.fillRect(p.x * w - 2, p.y * h - 2, 4, 4);
      ctx.fillStyle = "#ffd23f";
      for (const p of contactPoints(hand.landmarks)) {
        ctx.beginPath();
        ctx.arc(p.x * w, p.y * h, 7, 0, 2 * Math.PI);
        ctx.fill();
      }
    }
  }

  async function start() {
    setState("starting");
    setError("");
    try {
      const media = await openMedia("user");
      const video = videoRef.current as HTMLVideoElement;
      video.srcObject = media.video;
      await video.play();
      const canvas = canvasRef.current as HTMLCanvasElement;
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const s = live.current;
      Object.assign(s, { ...EMPTY, camera: `${video.videoWidth}x${video.videoHeight}` });
      const mic = media.audio
        ? await startMicrophone(media.audio, (o) => {
            s.onsets = [o, ...s.onsets].slice(0, 12);
          })
        : null;
      s.mic = mic ? `${mic.sampleRate} Hz` : null;
      s.micError = media.audioError;
      const landmarker = await createLandmarker();
      s.delegate = landmarker.delegate;
      const loop = startFrameLoop(video, landmarker, true, (frame, clock) => {
        const times = frameTimes.current;
        times.push(frame.t);
        while (times.length > 0 && frame.t - (times[0] as number) > 1000) times.shift();
        s.fps = times.length;
        s.hands = frame.hands.length;
        s.clock = clock;
        const floor = mic?.noiseFloor() ?? Number.NaN;
        s.noiseDb = Number.isFinite(floor) ? 10 * Math.log10(floor) : null;
        draw(frame);
      });
      session.current = { media, landmarker, loop, mic };
      setState("running");
    } catch (e) {
      stop();
      setError(e instanceof Error ? e.message : String(e));
      setState("error");
    }
  }

  function stop() {
    const s = session.current;
    session.current = null;
    if (!s) return;
    s.loop.stop();
    s.landmarker.close();
    void s.mic?.close();
    stopMedia(s.media);
    setState("idle");
  }

  const rows: [MessageKey, string][] = [
    ["debug.commit", __APP_COMMIT__],
    ["debug.fps", String(stats.fps)],
    ["debug.hands", String(stats.hands)],
    ["debug.clock", stats.clock ?? "-"],
    ["debug.delegate", stats.delegate || "-"],
    ["debug.camera", stats.camera || "-"],
    [
      "debug.mic",
      state !== "running"
        ? "-"
        : (stats.mic ?? `${t("debug.micOff")}${stats.micError ? ` (${stats.micError})` : ""}`),
    ],
    ["debug.noise", stats.noiseDb === null ? "-" : `${stats.noiseDb.toFixed(0)} dB`],
  ];

  return (
    <section class="debug">
      <div class="preview">
        <video ref={videoRef} playsInline muted />
        <canvas ref={canvasRef} />
      </div>
      <div class="controls">
        {state === "running" ? (
          <button type="button" onClick={stop}>
            {t("debug.stop")}
          </button>
        ) : (
          <button type="button" onClick={start} disabled={state === "starting"}>
            {state === "starting" ? t("debug.starting") : t("debug.start")}
          </button>
        )}
        {state === "error" && (
          <p class="error" role="alert">
            {t("debug.error")}: {error}
          </p>
        )}
      </div>
      <dl class="stats">
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt>{t(k)}</dt>
            <dd data-stat={k}>{v}</dd>
          </div>
        ))}
      </dl>
      <h2>{t("debug.onsets")}</h2>
      {stats.onsets.length === 0 ? (
        <p>{t("debug.onsetsEmpty")}</p>
      ) : (
        <ol class="onsets" data-stat="onsets">
          {stats.onsets.map((o) => (
            <li key={o.t} class={o.verdict}>
              {(o.t / 1000).toFixed(3)} s - {t(`verdict.${o.verdict}` as MessageKey)} -{" "}
              {(10 * Math.log10(o.energyRatio)).toFixed(0)} dB, flux {o.flux.toFixed(1)}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
