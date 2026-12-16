export interface MediaStreams {
  video: MediaStream;
  /** Null when the microphone was denied or is unavailable; the app falls back to vision only. */
  audio: MediaStream | null;
  /** Why the microphone is unavailable, e.g. "NotAllowedError: Permission denied". */
  audioError: string | null;
}

/**
 * Raw microphone: echo cancellation, noise suppression and auto gain smear sharp transients
 * and add latency, so all three are off.
 */
const RAW_AUDIO: MediaTrackConstraints = {
  echoCancellation: false,
  noiseSuppression: false,
  autoGainControl: false,
};

const describe = (e: unknown) =>
  e instanceof DOMException || e instanceof Error ? `${e.name}: ${e.message}` : String(e);

/**
 * Asks for camera and microphone together (one permission prompt on most browsers). Some
 * Android devices reject the combined request but allow each device on its own, so on
 * failure the camera and microphone are requested separately. A microphone failure is
 * reported, not thrown: the session continues vision only.
 */
export async function openMedia(
  facing: "user" | "environment",
  size: { width: number; height: number } = { width: 1280, height: 720 },
): Promise<MediaStreams> {
  const video: MediaTrackConstraints = {
    facingMode: facing,
    width: { ideal: size.width },
    height: { ideal: size.height },
    frameRate: { ideal: 30 },
  };
  try {
    const both = await navigator.mediaDevices.getUserMedia({ video, audio: RAW_AUDIO });
    return {
      video: new MediaStream(both.getVideoTracks()),
      audio: new MediaStream(both.getAudioTracks()),
      audioError: null,
    };
  } catch {
    const videoOnly = await navigator.mediaDevices.getUserMedia({ video });
    try {
      const audio = await navigator.mediaDevices.getUserMedia({ audio: RAW_AUDIO });
      return { video: videoOnly, audio, audioError: null };
    } catch (e) {
      return { video: videoOnly, audio: null, audioError: describe(e) };
    }
  }
}

/** The raw microphone on its own, for the tap check. Throws if it is denied or missing. */
export function openMicrophone(): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia({ audio: RAW_AUDIO });
}

export function stopMedia(streams: MediaStreams): void {
  for (const t of streams.video.getTracks()) t.stop();
  for (const t of streams.audio?.getTracks() ?? []) t.stop();
}
