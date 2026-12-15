import { useEffect, useRef, useState } from "preact/hooks";
import { type MediaStreams, openMedia, stopMedia } from "../adapters/media";
import {
  addDeskZone,
  checkDeskLayout,
  DESK_TARGETS,
  type FrameSize,
  type LayoutIssue,
  resizeZones,
} from "../core/layout";
import type { Zone } from "../core/types";
import type { MessageKey } from "../i18n";

export interface DeskLayout {
  zones: Zone[];
  width: number;
  height: number;
}

const DEFAULT_SIZE = 0.16;

/**
 * Tap-to-mark calibration on the mirrored front camera preview: targets in the order of their
 * numbers, then the two pads. Taps are in screen space, the same space the landmarks are
 * mirrored into, so zones and hands line up.
 */
export function DeskCalibration(props: {
  t: (key: MessageKey) => string;
  initial: DeskLayout | null;
  onSave: (layout: DeskLayout) => void;
}) {
  const { t } = props;
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const media = useRef<MediaStreams | null>(null);
  const [frame, setFrame] = useState<FrameSize | null>(null);
  const [zones, setZones] = useState<Zone[]>(props.initial?.zones ?? []);
  const [size, setSize] = useState(props.initial?.zones[0]?.h ?? DEFAULT_SIZE);
  const [error, setError] = useState("");

  useEffect(
    () => () => {
      if (media.current) stopMedia(media.current);
    },
    [],
  );

  useEffect(() => draw(), [zones, frame]);

  async function open() {
    setError("");
    try {
      const m = await openMedia("user");
      media.current = m;
      if (m.audio) for (const tr of m.audio.getTracks()) tr.stop();
      const video = videoRef.current as HTMLVideoElement;
      video.srcObject = m.video;
      await video.play();
      const fitFrame = () => setFrame({ width: video.videoWidth, height: video.videoHeight });
      fitFrame();
      video.onresize = fitFrame;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  function draw() {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx || !frame) return;
    canvas.width = frame.width;
    canvas.height = frame.height;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.lineWidth = Math.max(3, frame.height / 180);
    ctx.font = `bold ${Math.round(frame.height / 14)}px system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const z of zones) {
      const colour = z.kind === "target" ? "#ffd23f" : "#7fd1ff";
      const [x, y, w, h] = [
        z.x * frame.width,
        z.y * frame.height,
        z.w * frame.width,
        z.h * frame.height,
      ];
      ctx.strokeStyle = colour;
      ctx.fillStyle = `${colour}33`;
      ctx.fillRect(x, y, w, h);
      ctx.strokeRect(x, y, w, h);
      ctx.fillStyle = colour;
      ctx.fillText(z.kind === "target" ? z.id.slice(1) : "P", x + w / 2, y + h / 2);
    }
  }

  function tap(e: MouseEvent) {
    if (!frame) return;
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const at = { x: (e.clientX - rect.left) / rect.width, y: (e.clientY - rect.top) / rect.height };
    setZones((zs) => addDeskZone(zs, at, size, frame));
  }

  function resize(next: number) {
    setSize(next);
    if (frame) setZones((zs) => resizeZones(zs, next, frame));
  }

  const issues = frame ? checkDeskLayout(zones, frame) : [];
  const incomplete = issues.find((i) => i.kind === "incomplete");
  const problems = issues.filter((i) => i.kind !== "incomplete");
  const name = (id: string) => t(`target.${id}` as MessageKey);
  const describe = (i: LayoutIssue) => {
    switch (i.kind) {
      case "outOfFrame":
        return `${name(i.zoneId)} ${t("desk.issue.outOfFrame")}`;
      case "tooSmall":
        return `${name(i.zoneId)} ${t("desk.issue.tooSmall")} (${i.px} px)`;
      case "overlap":
        return `${name(i.a)} ${t("desk.issue.overlap")} ${name(i.b)}`;
      default:
        return "";
    }
  };
  const targets = zones.filter((z) => z.kind === "target").length;
  const instruction = !incomplete
    ? t("desk.complete")
    : targets < DESK_TARGETS
      ? `${t("desk.tapTarget")} ${targets + 1}`
      : t("desk.tapPad");

  return (
    <section class="calibration">
      <p class="rotate-hint">{t("desk.rotate")}</p>
      {!frame && (
        <button type="button" onClick={open}>
          {t("desk.openCamera")}
        </button>
      )}
      {error && (
        <p class="error" role="alert">
          {error}
        </p>
      )}
      <div
        class="preview calibrate"
        hidden={!frame}
        style={
          frame
            ? {
                aspectRatio: `${frame.width} / ${frame.height}`,
                width: `min(100%, calc(70vh * ${frame.width / frame.height}))`,
              }
            : undefined
        }
      >
        <video ref={videoRef} playsInline muted />
        <canvas ref={canvasRef} onClick={tap} data-testid="calibration-canvas" />
      </div>
      {frame && (
        <>
          <p class="instruction" data-stat="instruction">
            {instruction}
          </p>
          {problems.length > 0 && (
            <ul class="issues" data-stat="issues">
              {problems.map((p) => (
                <li key={describe(p)}>{describe(p)}</li>
              ))}
            </ul>
          )}
          <div class="controls row">
            <label>
              {t("desk.size")}{" "}
              <input
                type="range"
                min={0.06}
                max={0.35}
                step={0.01}
                value={size}
                onInput={(e) => resize(Number(e.currentTarget.value))}
              />
            </label>
            <button
              type="button"
              class="secondary"
              onClick={() => setZones((zs) => zs.slice(0, -1))}
            >
              {t("desk.undo")}
            </button>
            <button type="button" class="secondary" onClick={() => setZones([])}>
              {t("desk.clear")}
            </button>
            <button
              type="button"
              disabled={issues.length > 0}
              onClick={() =>
                frame && props.onSave({ zones, width: frame.width, height: frame.height })
              }
            >
              {t("desk.save")}
            </button>
          </div>
        </>
      )}
    </section>
  );
}
