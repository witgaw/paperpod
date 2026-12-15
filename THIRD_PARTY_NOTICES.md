# Third-party notices

Components shipped to users, with their licences. Build and test tooling is not listed.

| Component | Use | Licence | Where |
|---|---|---|---|
| [Preact](https://preactjs.com/) | UI rendering | MIT | bundled JS |
| [MediaPipe Tasks Vision](https://github.com/google-ai-edge/mediapipe) `@mediapipe/tasks-vision` 1.2.3 | Hand landmarker API and WASM runtime | Apache 2.0 | bundled JS; `mediapipe/wasm/` in the build, copied from the npm package, licence alongside |
| MediaPipe hand landmarker model (`hand_landmarker.task`, float16, version 1) | Hand landmark detection | Apache 2.0 | `public/models/`, licence alongside |

The model was downloaded from
`https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task`
and has SHA-256 `fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1`.
