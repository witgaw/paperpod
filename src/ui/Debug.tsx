import { useEffect, useRef, useState } from "preact/hooks";
import { type FrameClock, type FrameLoop, startFrameLoop } from "../adapters/frameLoop";
import { createLandmarker, type Landmarker } from "../adapters/handLandmarker";
import { type MediaStreams, openMedia, stopMedia } from "../adapters/media";
import { type Microphone, startMicrophone, unlockAudio } from "../adapters/microphone";
import { contactPoints } from "../core/geometry";
import type { TraceOnset } from "../core/trace";
import type { LandmarkFrame } from "../core/types";
import type { MessageKey } from "../i18n";

const RESOLUTIONS = {
  "1280x720": { width: 1280, height: 720 },
  "640x480": { width: 640, height: 480 },
} as const;
type Resolution = keyof typeof RESOLUTIONS;

/** Median of a small sample. */
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length === 0 ? 0 : (s[Math.floor(s.length / 2)] as number);
};

interface Stats {
  fps: number;
  cameraFps: number;
  inferenceMs: number;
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
  cameraFps: 0,
  inferenceMs: 0,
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
  const frameTimes = useRef<{ t: number; presented: number; ms: number }[]>([]);
  const [resolution, setResolution] = useState<Resolution>("1280x720");
  const [videoSize, setVideoSize] = useState({ width: 16, height: 9 });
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
    // Audio must be started inside the tap's handler, before any await (iOS Safari).
    const audio = unlockAudio();
    try {
      const media = await openMedia("user", RESOLUTIONS[resolution]);
      const video = videoRef.current as HTMLVideoElement;
      video.srcObject = media.video;
      await video.play();
      const s = live.current;
      Object.assign(s, { ...EMPTY });
      // The overlay must match the video's own shape, which flips when the phone rotates
      // (a portrait phone camera delivers 720x1280).
      const fitOverlay = () => {
        const canvas = canvasRef.current as HTMLCanvasElement;
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        setVideoSize({ width: video.videoWidth, height: video.videoHeight });
        s.camera = `${video.videoWidth}x${video.videoHeight}`;
      };
      fitOverlay();
      video.onresize = fitOverlay;
      const mic = media.audio
        ? await startMicrophone(
            media.audio,
            (o) => {
              s.onsets = [o, ...s.onsets].slice(0, 12);
            },
            audio,
          )
        : null;
      if (!mic) void audio.close().catch(() => {});
      s.mic = mic ? `${mic.sampleRate} Hz` : null;
      s.micError = media.audioError;
      const landmarker = await createLandmarker();
      s.delegate = landmarker.delegate;
      frameTimes.current = [];
      const loop = startFrameLoop(video, landmarker, true, (frame, info) => {
        const times = frameTimes.current;
        times.push({ t: frame.t, presented: info.presentedFrames, ms: info.inferenceMs });
        while (times.length > 1 && frame.t - (times[0] as { t: number }).t > 1000) times.shift();
        const first = times[0] as { t: number; presented: number };
        const span = (frame.t - first.t) / 1000;
        s.fps = times.length;
        s.cameraFps = span > 0 ? Math.round((info.presentedFrames - first.presented) / span) : 0;
        s.inferenceMs = median(times.map((x) => x.ms));
        s.hands = frame.hands.length;
        s.clock = info.clock;
        const floor = mic?.noiseFloor() ?? Number.NaN;
        s.noiseDb = Number.isFinite(floor) ? 10 * Math.log10(floor) : null;
        draw(frame);
      });
      session.current = { media, landmarker, loop, mic };
      setState("running");
    } catch (e) {
      if (audio.state !== "closed") void audio.close().catch(() => {});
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
    if (videoRef.current) videoRef.current.onresize = null;
    s.landmarker.close();
    void s.mic?.close();
    stopMedia(s.media);
    setState("idle");
  }

  const rows: [MessageKey, string][] = [
    ["debug.commit", __APP_COMMIT__],
    ["debug.fps", String(stats.fps)],
    ["debug.cameraFps", String(stats.cameraFps)],
    ["debug.inference", `${stats.inferenceMs.toFixed(0)} ms`],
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
      <div
        class="preview"
        style={{
          aspectRatio: `${videoSize.width} / ${videoSize.height}`,
          // Fill the width, but keep a portrait preview from running off the screen.
          width: `min(100%, calc(70vh * ${videoSize.width / videoSize.height}))`,
        }}
      >
        <video ref={videoRef} playsInline muted />
        <canvas ref={canvasRef} />
      </div>
      <div class="controls">
        {state === "running" ? (
          <button type="button" onClick={stop}>
            {t("debug.stop")}
          </button>
        ) : (
          <>
            <label>
              {t("debug.resolution")}{" "}
              <select
                value={resolution}
                onChange={(e) => setResolution(e.currentTarget.value as Resolution)}
                disabled={state === "starting"}
              >
                {Object.keys(RESOLUTIONS).map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </label>{" "}
            <button type="button" onClick={start} disabled={state === "starting"}>
              {state === "starting" ? t("debug.starting") : t("debug.start")}
            </button>
          </>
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
