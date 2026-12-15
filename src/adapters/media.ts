export interface MediaStreams {
  video: MediaStream;
  /** Null when the microphone was denied or is unavailable; the app falls back to vision only. */
  audio: MediaStream | null;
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

/**
 * Asks for camera and microphone together (one permission prompt on most browsers). If that
 * fails, retries the camera alone so a denied microphone does not block the session.
 */
export async function openMedia(facing: "user" | "environment"): Promise<MediaStreams> {
  const video: MediaTrackConstraints = {
    facingMode: facing,
    width: { ideal: 1280 },
    height: { ideal: 720 },
    frameRate: { ideal: 30 },
  };
  try {
    const both = await navigator.mediaDevices.getUserMedia({ video, audio: RAW_AUDIO });
    return {
      video: new MediaStream(both.getVideoTracks()),
      audio: new MediaStream(both.getAudioTracks()),
    };
  } catch {
    const only = await navigator.mediaDevices.getUserMedia({ video });
    return { video: only, audio: null };
  }
}

export function stopMedia(streams: MediaStreams): void {
  for (const t of streams.video.getTracks()) t.stop();
  for (const t of streams.audio?.getTracks() ?? []) t.stop();
}
