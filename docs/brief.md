# Brief: paperpod, a reaction trainer PWA

This is the product and engineering brief. It is the source of truth for scope and
decisions. It lives in the repo as `docs/brief.md` and is changed by pull request like any
other file. When the brief and the code disagree, fix one of them in the same PR.

## How this project is built (read first)

- **Public, open-source repo** (`witgaw/paperpod`, MIT licence). Most code is written by AI
  coding agents working from this brief and the issue tracker. Humans review, run the
  on-device tests and merge.
- **Write for a reader who has only the checkout.** No references to chats, plans, private
  docs or "the previous session" in code, comments, commits, issues or docs. State the
  rationale in place.
- **Agents cannot touch a phone.** Two consequences:
  - Everything that can be verified without a device must be verifiable in CI: unit tests on
    the pure core, headless browser tests with fake camera and microphone.
  - Everything that needs a device is an explicit **human checkpoint** with a written protocol
    (`docs/device-test.md`) and a result template. The human attaches a **session trace** (see
    below) to the issue, and agents turn traces into fixtures. This is the main loop of the
    project: agent ships, human tests on a phone, trace comes back, agent fixes against it.
- **Session trace export is an M1 feature, not polish.** A debug toggle records, per session:
  settings, cue times, every landmark frame (timestamp, 21 points per hand, handedness), every
  audio onset candidate (timestamp, energy, flux, accepted or rejected and why), and the final
  rep records. Export as one JSON file via the share sheet. Traces contain no video and no
  audio, only numbers, so they can be committed as fixtures under `fixtures/`. The format is
  versioned and compact: landmarks as flat number arrays, coordinates rounded to 4 decimal
  places, times to 0.1 ms (a 2-minute two-hand session is otherwise several MB of JSON).
- **Decision log** at `docs/decisions.md`: one short entry per decision (context, decision,
  consequences). Add an entry whenever a choice in this brief is changed or a brief gap is
  filled.
- **Repo conventions:** small PRs, one logical change each, conventional-commit subjects
  without scopes, CI green before merge. `AGENTS.md` at the root (with `CLAUDE.md` as a
  symlink) holds the agent working rules: how to run, test, lint, what is generated, where the
  device protocol is. Issues follow the milestones below; each scope bullet is one issue.
- **Privacy:** no names of real people in committed files. Call the user "the player". The
  app makes no network requests after the first load. A CI test asserts this (any request to a
  non-origin host fails the test).
- **Licences:** code MIT. Mascot and audio clips are made for this project and released CC
  BY 4.0. MediaPipe model and WASM files are Apache 2.0; keep their LICENSE next to the files.
  List everything in `THIRD_PARTY_NOTICES.md`.
- **Hyphens only** in all text; no em or en dashes.

## Name & branding
- Repo and app name: **paperpod**. URL `witgaw.github.io/paperpod`.
- **Mascot:** an original, simple **star-nosed mole**, the fastest forager in the animal
  kingdom.
  - **Cute, not creepy.** Draw the star nose as a simple stylised flower or star: a few rounded
    petals, not 22 realistic tentacles. Big friendly eyes or a smile, soft rounded shapes.
  - Flat vector style, legible at 32 px. Author it as hand-written SVG under `assets/` (agents
    can write this). A script renders the PNG icon sizes from the SVG; the PNGs are committed
    because the manifest needs them. Used for the app icon, the splash screen, and the
    personal-best celebration (a short CSS animation of the mole is enough).
  - Keep it original. Nothing resembling "Whac-A-Mole" branding.
- Tone: friendly, not childish. The first player is a recreational tennis player in his
  sixties; the app should suit any adult athlete.

## Goal
A web app (PWA) that turns a phone and a few paper targets on a wall or a desk into a
reaction-time trainer. The app calls out or lights up a target, detects when the player
touches it via the camera and microphone, and records the reaction time.

**Primary use: indoors at home**, on a free wall or a desk. Design for indoor lighting and
household noise. Court or outdoor use is out of scope.

## Platform & stack
- Static PWA, installable via "Add to Home Screen". Must work in **iOS Safari** (primary),
  Android Chrome and desktop Chrome.
- TypeScript + Vite + Preact (small, JSX, works with Vite). Vitest for unit tests, Playwright
  for browser tests, Biome for lint and format (one tool). npm, Node LTS. No backend.
- **Layering, so the core is testable without a device:**
  - `src/core/`: pure TypeScript, no DOM, no timers. Rep state machine (idle, armed, cued,
    touched, timeout, false start), zone geometry, audio-vision fusion, statistics, personal
    bests, CSV and JSON serialisation. Inputs are timestamped events; outputs are records.
    100% of fusion and state-machine logic lives here and is tested against trace fixtures.
  - `src/adapters/`: thin wrappers over the browser: camera, HandLandmarker, microphone
    AudioWorklet, audio output, IndexedDB, wake lock, clocks. Each exposes the same event
    shapes the core consumes, so a trace can replace the adapters in tests.
  - `src/ui/`: screens. Minimal logic.
- `HandLandmarker` from `@mediapipe/tasks-vision`, GPU delegate with CPU fallback, single-
  threaded WASM build (GitHub Pages cannot set the COOP/COEP headers needed for threads).
  `PoseLandmarker` is not used. (If hand tracking at wall distance proves unreliable in M3, the
  pose model's wrist and index landmarks are the fallback to evaluate; record that in the
  decision log if it happens.)
- Back camera (`facingMode: "environment"`) for the wall profiles, front camera
  (`facingMode: "user"`) for Desk mode. Wake Lock API keeps the screen on.
- Microphone via `getUserMedia` with `echoCancellation`, `noiseSuppression` and
  `autoGainControl` all **false**; the defaults smear sharp transients and add latency. Do not
  pin `sampleRate` on the `AudioContext`; let it match the device (Safari fails to connect a
  mic stream to a context with a different rate).
- Store everything in IndexedDB, request `navigator.storage.persist()`, offer CSV export and
  JSON backup. No accounts, no analytics, no network after load.

## Timing model (one reference clock)
- The reference clock is `performance.now()`. Camera frames come from
  `requestVideoFrameCallback`. Stamp each frame with the metadata `captureTime` where the
  browser provides it (Chrome does for camera streams), otherwise `presentationTime`; both are
  on this clock. Record which one was used in the trace. Audio events
  from the worklet are in `AudioContext` time; convert with `AudioContext.getOutputTimestamp()`
  once per second and interpolate.
- **Audio cue t0 is measured, not scheduled.** The microphone hears the phone's own cue. The
  onset detector marks the cue's acoustic onset and that is t0. Output latency and input
  latency then cancel, because tap and cue are timed on the same input path. Scheduling time
  is the fallback if the cue is not heard within 200 ms of its scheduled start (for example
  the volume is very low), and the rep is then flagged "lower precision".
- **Visual cue t0** is the `requestAnimationFrame` timestamp of the frame that paints the cue.
  Unlike the audio cue, nothing cancels here. Two constant biases add to every visual-cue
  reaction time: display latency (roughly 1-3 frames) and microphone input latency (the tap
  is heard later than it happens; typically 10-30 ms, device dependent). Together they are
  plausibly 30-60 ms, the same order as the visual-vs-audio difference the app wants to show.
  - The M1 slow-motion test measures the **combined visual offset** per device model (slow-mo
    time vs app time over 10 reps, median difference).
  - Store it as a per-device setting `visualOffsetMs` (default 0 until measured, editable in
    advanced settings) and subtract it from every visual-cue reaction time. Record both the
    raw and the corrected value in the rep record and the trace.
  - Visual and audio cue results are only shown side by side once the offset is set;
    until then the UI labels visual times "uncorrected".
- **Vision timestamps are late by a constant plus frame spacing.** `presentationTime` is when
  the frame reached the compositor, not when the sensor captured it; camera pipeline latency
  is commonly 30-100 ms and device dependent. On top of that, a touch is first seen in the
  next frame, 0-1 frame interval later (0-50 ms at 20-30 fps). Neither cancels.
  - Store a per-device **`visionOffsetMs`**: the median of (vision touch timestamp - matched
    audio onset timestamp) over reps that have both. It is computed from a trace, no slow
    motion needed, and aligns vision timestamps to the audio timeline. A vision-only reaction
    time corrected by `visionOffsetMs` (and `visualOffsetMs` for visual cues) is then on the
    same footing as an audio-timed one.
  - Subtract it from every vision timestamp before fusion and before computing a vision-only
    reaction time. Store raw and corrected values, as for `visualOffsetMs`. Default 0 until
    measured.
  - After correction the residual error is about half a frame interval plus jitter, which is
    what makes the +-50 ms vision-only target reachable.
- **Acoustic travel** adds a small constant bias: about 3 ms per metre from the tap to the
  phone (about 6-8 ms at wall distance, about 1 ms on a desk). Note it in the docs; do not
  correct for it.
- **Reaction time = touch onset - t0.** Touch onset comes from the microphone when available,
  otherwise from vision (see Touch detection).
- **Anticipation rule:** a touch under 100 ms after t0 is physically impossible as a reaction.
  Discard the rep and show "too early", same as a false start. The rule applies to the
  corrected reaction time (after `visualOffsetMs` and `visionOffsetMs`), so a constant device
  bias cannot hide or create an anticipation.
- **Precision targets:** about +-10 ms with an audio onset, +-50 ms vision-only (Tripod and
  Desk; Simple vision-only is worse, see the profile table). The acceptance test is in
  Acceptance criteria.

## Physical setup
- **Targets:** 3-8 coloured paper squares or sticky notes with large numbers, roughly A5 or
  larger. Chest-to-head height, spread over 1.5-2 m of wall, at least 40 cm apart.
- **Camera position (Tripod profile):**
  - Phone on a tripod or clamp, 2-2.5 m from the wall, off to one side.
  - Viewing axis about **45-60 degrees to the wall surface**, not head-on.
  - About 1.5-1.8 m high, tilted slightly down.
- **Why the angle:**
  - The microphone decides *when* a touch happens, so the angle is no longer needed to tell
    hover from touch when audio works. It still matters for the vision-only fallback: head-on,
    a hand hovering in front of a target looks like one touching it; from an angle the gap is
    visible.
  - It keeps the player's body from blocking the targets.
  - Much steeper than 60 degrees and the far targets become too small.
- **Distance is the main vision risk.** At 2.5 m a hand is about 50-70 px tall in a 1280 px
  frame, near the lower limit of what the hand model tracks reliably. Mitigations, in order:
  keep the camera at 2-2.5 m; run the landmarker at 1280x720 for wall profiles and accept a
  lower frame rate; crop the input to the band of calibrated targets plus margin before
  inference so the hand is larger in the model's input. Validate in the M3 spike before
  building the wall profiles.
- **Mounting:** any stable support at roughly the right height and angle works: clamp mount on
  a chair or door frame, shelf, bookcase, window sill, phone leaned against something.
  Calibration is per-session (tap the targets), so exact position does not matter.
- **Doesn't work:** phone flat on the floor or taped flat to the wall. Say this in the
  first-launch setup card.
- **Player position:** about 1 m from the wall, on the side away from the camera.
- **In-app setup check:** the calibration screen confirms that every target is visible and at
  least about 40x40 px in the frame, and warns if not.

### Setup profiles (picked at calibration, saved with the layout)
Four profiles: **Simple** and **Tripod** (wall, audio cues) below, **Desk** (tabletop, visual
cues) and **Laptop** (upright laptop, visual cues, no targets) in their own sections.

| | **Simple** | **Tripod** |
|---|---|---|
| Phone placement | Propped on a table, shelf or chair, roughly facing the wall. Head-on is OK. | Tripod or clamp, 1.5-1.8 m high, 45-60 degrees to the wall, 2-2.5 m away |
| Targets | 3-4, compact layout (within about 1 m) | 4-8, spread over 1.5-2 m |
| Touch detection | Audio-vision fusion. Microphone on by default; head-on vision alone cannot separate hover from touch, so vision-only reps are "lower precision" | Audio-vision fusion. Vision-only fallback works because of the angle |
| Precision | +-10 ms with audio, worse than +-50 ms vision-only | +-10 ms with audio, +-50 ms vision-only |
| Drills | Random, Focus, Sequence | All, including Home Base and Hand rule |
| Typical use | Quick 5-minute sessions | Longer sessions on a bigger wall (hallway, garage) |

- Personal bests are kept **separate per profile** because the physical task differs (reach
  distance, target spread), not because of timing precision.
- In Simple mode, if the microphone is denied or the room is too noisy, fall back to
  vision-only and mark those sessions "lower precision".
- The first-launch setup card shows the three profiles with a picture of each. Default to
  Desk.

### Desk mode (third profile: one device, visual cues)
Exists because the wall profiles can only use audio cues: the player faces the wall and cannot
see the phone. Desk mode gives true **visual** cues with a single device. It is also the MVP
because it is the easiest setup to make reliable.
- **Orientation: landscape.** Desk mode runs in landscape. A front camera covers only about
  +-30 degrees horizontally in portrait, which is too narrow for a spread of targets; landscape
  gives about +-35 degrees and a wider screen for spatial cues. The wall profiles stay
  portrait.
- **Setup:**
  - Phone **propped in landscape, upright or leaned back only slightly**, on a desk at the far
    edge of the play area, facing the player, so the front camera sees the desk surface in
    front of it as well as the hands. Leaning back tilts the camera up and away from the desk;
    the calibration preview shows whether the targets and home pads are in view.
  - In landscape the front camera sits at one end of the phone, not in the middle. Centre the
    arc on the camera, not on the screen; the setup diagram marks the camera position.
  - Don't lay the phone flat: neither camera then sees the hands. Say this in the setup card.
- **Layout: an arc in front of the phone.** Nothing goes beside the phone; anything more than
  about 35 degrees off the camera's axis is out of frame.
  - Four targets (sticky notes or coins) on an arc about 30-40 cm in front of the phone,
    spread across about +-20 cm: left, centre-left, centre-right, right.
  - **Two home pads** nearest the player, about 45-55 cm from the phone, one under each hand,
    roughly shoulder-width apart.
  - The setup card shows this layout as a diagram with distances.
  - Calibrate by tapping on the preview, as for the wall profiles. The preview is mirrored
    like a selfie so left and right feel natural; zones are stored in mirrored screen space and
    the hand-rule stretch must account for MediaPipe handedness being reported from the
    camera's point of view.
- **Touch resolution** follows the shared rule in Touch detection. Desk zones can be generous
  because targets are far apart in the frame.
- **Start position:**
  - The cue arms only once **both hands are visible, resting on the home pads and still for
    about 0.3 s**. Hands are identified **by which pad they rest on, not by MediaPipe's
    handedness label** (about 90% reliable and flipped by the mirrored preview): whatever hand
    is on the left pad is "left" for that rep. Use a hysteresis margin around the pads so landmark jitter does not count
    as leaving.
  - The random delay starts after that.
  - A hand leaving its pad before the cue is a false start: discard the rep, show "too early".
  - **Pads take priority over targets.** The camera sits a few centimetres above the desk and
    looks across it, so the far home pads appear just above the near targets in the image and
    the fingertips of a resting hand can fall inside a target zone. A hand whose palm centre
    is on its pad is "on the pad" and none of its contact points count as being in a target
    zone, for touches and for the "hand already in a target zone" false start alike.
    Calibration warns when a pad zone and a target zone overlap in the image.
- **Cue (default: spatial):**
  - Split the landscape screen into **four vertical bands matching the arc** (left to right,
    as the player sees it) and light up the band of the called target, bright colour on black.
    No symbol to decode.
  - Optional: a large arrow (adds a decoding step), a full-screen colour flash for Focus,
    audio-only cues for comparison, and audio + visual.
  - Log the cue type with every rep so visual and audio reaction times can be compared, after
    the `visualOffsetMs` correction (see Timing model).
- **Touch:** fingertip in the target zone plus microphone onset of the tap on the desk (same
  fusion rule as the wall). A desk tap is loud and sharp.
- **Drills:** Random, Focus (colour distractors on screen), Sequence, Hand rule (stretch).
- **Results:** personal bests per profile, per mode and per cue type (visual vs audio).
- **Screen:** after the cue, keep it lit until the touch or timeout, then flash the reaction
  time in large text. Wake lock on. (Web pages cannot set screen brightness; the setup card
  asks the player to turn brightness up.)

### Laptop mode (fourth profile: upright laptop, no targets to place)
The quickest setup: a laptop stands open on a desk, its webcam facing the player. There is
nothing to stick down and nothing to calibrate.
- **Start:** the rep arms as soon as both hands are in view; there is no "hold still" step.
  The random delay doubles as settling time, and sides are measured from where the hands were
  when the cue appeared. A fast sideways move before the cue, once the hands have had 0.4 s
  to settle, is a false start (decision 21).
- **Cue:** an arrow in one hand's half of the screen, pointing to the side to hit. "Simple":
  each hand to its own side (2 cues). "Cross": either hand to either side (4 cues).
- **Touch:** the player hits the desk on that side, anywhere, in or out of view. The microphone
  times the hit; the side is the direction the hand moved (at least 10% of the frame width, or 3% for a
  hand that has left the view, which a hit on the desk usually does). With no hand that far
  sideways, a hand brought straight down (20% of the frame height, or 6% before leaving the
  view) hits its own side, unless it drifted toward the other side.
  A sound while both hands are still near their starts is ignored.
- **No hit heard:** the side is recorded but the rep has no time.
- **Drills:** Random (left or right), Focus. A two-choice reaction test with a short reach, so
  personal bests are separate from Desk.
- Camera: the laptop's front camera, mirrored. Works in desktop Chrome and Safari.

### Audio + vision fusion (core design, not optional polish)
- **Vision decides *where*; audio decides *when*.** A single microphone cannot tell which
  target a sound came from, but it times a sound to about 1 ms, which beats 30 fps video.
- **Touch rule:**
  - The microphone detects a sound onset inside [t0 + 100 ms, t0 + timeout].
  - A contact point (see Touch detection) must be inside a target zone in a frame whose
    corrected timestamp (after `visionOffsetMs`) is within -100 ms to +250 ms of that onset
    (the hand stays at the wall after the hit, so the window is asymmetric).
  - Reaction time = onset - t0. The touched target comes from vision.
  - Vision touch with no audio onset (quiet touch, noisy room): use the vision timestamp and
    flag the rep "lower precision".
  - Audio onset with no matching hand: ignore it (a door, the TV, a dog).
- **Onset detection:**
  - Short-time energy and spectral flux on the raw microphone signal in an `AudioWorklet`,
    with an adaptive noise floor. Output candidates with their features to the trace even when
    rejected, so thresholds can be tuned from traces.
  - The app's own cue sound: ignore onsets for the **duration of the cue clip plus 100 ms**,
    except that the first onset after the scheduled cue start is recorded as the cue t0 (see
    Timing model). A fixed 150 ms blank is not enough; spoken number clips last 300-500 ms.
    The vision gate rejects any remaining cue-sound onsets anyway, because the hand is still
    at rest.
  - Sensitivity calibration during setup: "tap each target once". Onsets quieter than a
    fraction of the quietest check hit are ignored; the threshold is stored per profile and
    cleared when the Desk layout changes (decision 17).
- **Targets that make noise:** recommend sticking the coloured target on a slightly loose
  sheet of **tin foil or crinkly paper** for a loud, sharp, high-frequency sound. Keep the
  coloured paper on top; bare foil glares and confuses the camera. Plain sticky notes on a hard
  wall also work: the hand slap itself is the sound.
- **Microphone permission** is requested together with the camera. Handle "denied" by falling
  back to vision-only.
- **Known iOS risk (verify in M1):** capturing the microphone switches the iOS audio session to
  a play-and-record mode that can make speaker playback markedly quieter. If cues are too quiet
  at 2-3 m, offer a "microphone off" toggle for the wall profiles and recommend a Bluetooth
  speaker. Record the measured behaviour in the decision log.
- **Stretch: audio-only mode (no camera).** One target, timing only, for a quick simple
  reaction-time test anywhere. Telling targets apart by material sound is an experiment at
  best.

## Core flows
1. **Calibrate.**
   - Live camera preview. The player taps the screen to place each target zone, which is
     resizable and numbered automatically in tap order. The setup card says "tap the targets
     in the order of your numbers". Zones can be renumbered afterwards.
   - **Labels on the physical targets are for the human only.** Detection uses only the
     calibrated zone positions, never the paper.
   - Targets can be anything visible. Layouts are saved and reusable. Manual placement is the
     MVP; automatic detection of coloured squares is a stretch goal.
2. **Configure a session.** Essentials on one screen: mode, reps (default 20), random delay
   (default 1-2.5 s), timeout (default 2 s), cue type (audio, visual, both; visual only in
   Desk). Everything else comes from presets or an "advanced" section.
3. **Start.** One tap. It unlocks audio on iOS, then counts down 5 s with beeps so the player
   can walk to the start position.
4. **Drill loop.** Each rep: wait the random delay, give the cue, detect the first touch on any
   target, record reaction time, target, correct or wrong, or timeout, give short feedback (a
   tone plus the time in large text).
5. **Results.** Session summary: median and best reaction time, accuracy, per-target
   breakdown. History chart of median reaction time across sessions.

## Personal bests & progress (all on the device)
- Personal bests: fastest single rep, best session median, best accuracy, longest streak of
  correct reps, total sessions and reps.
- **PB key = profile + mode + cue type.** Number of targets is stored with the session and
  shown as context, but does not split PBs: with a few sessions a week, finer keys leave every
  cell nearly empty.
- Celebrate a new PB at the end of a session: a highlight on the results screen plus a sound
  and the mole animation. During a rep show only the time.
- **Progress view:** weekly median trend, "vs. last 5 sessions", a calendar heatmap of
  training days.
- Sessions with an unusual setup are "not PB-eligible": timeout under 1 s, fewer than 10 reps,
  or more than 20% lower-precision reps.
- Reset (per mode, or all) and JSON backup/restore. Data lives only on the phone. iOS can
  evict site data that is not used for a while; installing to the home screen and
  `storage.persist()` reduce the risk, the backup removes it.

## Modes (modelled on BlazePod's light logics)
- **Random:** a random target each rep.
- **Home Base:** one target is "home". After each called target the player must touch home
  before the next cue fires (the tennis "recover to centre" pattern). Log both the reaction
  time to the target and the recovery time back to home.
- **Focus (go/no-go):** the medium decides how distractors are presented.
  - *Desk (visual):* two or more screen regions light up at once in different colours; only the
    session's "go" colour should be touched.
  - *Wall (audio):* each cue is either a number (go) or a no-go word ("stop" / "nie"); on a
    no-go word the player must not move. A touch after a no-go cue is a false hit.
  - A false hit on a distractor or no-go is an error. "Strike out" ends the session after N
    false hits (configurable, default 3). Distractors: 1-3 (Desk only).
- **Sequence:** call N targets (2-5) in a fixed or random order; the player touches them in
  that order. On the wall the numbers are spoken back to back; t0 is the onset of the first
  number, and the recorded time is from t0 to the last correct touch. Each intermediate touch
  is also logged.
- **Hand rule (stretch):** the cue colour (Desk) or a word (wall, "left"/"right") decides
  which hand must be used. Wrong hand counts as an error.
  - *Desk:* the hand is identified by the home pad it started on and tracked through the rep
    (nearest hand to its previous position), so MediaPipe handedness is not needed.
  - *Wall:* checked with MediaPipe handedness, which is only about 90% reliable.
- **Two-player (stretch):** each player has their own cue (colour on Desk, name on the wall)
  and the same targets. In "first to hit" the first touch wins the rep.

## Session settings
- **Delay before the next cue:** none, fixed (X s), or random (min-max s).
- **Session ends:** after N reps, after T seconds, or whichever comes first.
- **Rounds** (M4): N rounds with a configurable rest, countdown and audio "go".
- **Presets:** ship with a few built-in drills ("Warm-up: Random 20 reps", "Home Base 60 s",
  "Focus: 2 distractors, 3 strikes", "Sequence of 3") and let the player save their own.
- A cue always ends on touch or timeout, whichever first; this is not a setting.

## Touch detection (one rule, all profiles)
- Track six contact points per hand: the five fingertips (landmarks 4, 8, 12, 16, 20) and the
  **palm centre** (mean of landmarks 0, 5, 9, 13, 17). A slap lands on the palm, so fingertips
  alone miss touches.
- A **vision touch** is: any contact point inside a target zone (zone expanded by a
  configurable margin) **and** that point's speed below a threshold, for at least 2
  consecutive frames. The vision timestamp is the first of those frames, not the confirming
  one.
- **Zone membership is the rule in every profile.** Movement direction is only a tie-breaker
  when contact points fall in two zones at once (pick the zone the hand was moving toward over
  the previous 100 ms).
- The microphone onset refines the timestamp per the fusion rule above.
- **False start:** a hand already inside a target zone when the cue fires, or (Desk) a hand
  leaving a home pad before the cue, discards the rep.
- **Occlusion:** warn on the calibration screen if a target zone is not visible.
- Inference results are stamped with the camera frame's `presentationTime`, not the time the
  result arrives.

## Audio cues
- Pre-generated number clips (1-8) and words played via Web Audio. Do not use
  `speechSynthesis` at runtime: its latency is unpredictable.
- Clips are generated once (any TTS or a recording) and committed as short, trimmed, peak-
  normalised files with a sharp start, so t0 is well defined. Clip durations are stored in a
  manifest for the onset blanking.
- Polish and English, switchable, plus a beep-only option.
- iOS needs a user tap to unlock audio. Handle this on the Start button.

## Languages (Polish + English)
- The whole app supports **Polish and English**: UI text, audio cues, results, setup card,
  error messages, CSV headers.
- Default from `navigator.language`: Polish for `pl*`, English otherwise. A persisted switch in
  Settings.
- All strings in per-language files (`pl.json`, `en.json`). No hardcoded text in components. A
  CI test fails if the two files have different key sets.
- Numbers and dates per locale with `Intl` (`0,42 s` in Polish, `0.42 s` in English).
- CSV: UTF-8 with BOM. In Polish, use `;` as the separator and a decimal comma, because Polish
  Excel reads `,`-separated files as one column; in English use `,` and `.`. Dates ISO 8601.
- Audio clips for both languages (numbers 1-8, "start", "stop"/"nie", "left"/"right",
  "done"/"koniec").

## UX
- Large, high-contrast UI readable from 2-3 m (the phone sits across the room). Minimal text.
- Start and stop with one tap.
- No onboarding wall. A 3-step "how to set up" card on first launch.
- Permissions: expect iOS to ask for camera and microphone again on each launch of an
  installed PWA. The Start flow must tolerate that without losing the configured session.

## Hosting & distribution
- Purely client-side. No server, no running costs beyond free static hosting.
- GitHub Pages via a GitHub Actions workflow on every push to `main`. The Vite `base` comes
  from an environment variable so the same build works at `/paperpod/` and on a custom domain.
- Self-host the MediaPipe model and WASM files in the repo. The service worker precaches them
  on first load. Files over a few MB are committed directly, not via LFS (Pages and Actions
  bandwidth for LFS is limited).
- PWA manifest: app name in Polish and English, icons including `apple-touch-icon`,
  `display: standalone`, theme colour. No orientation lock in the manifest (Desk mode needs
  landscape, the wall profiles portrait). Each screen requests or prompts for its orientation:
  try `screen.orientation.lock()` where supported, otherwise show a "rotate your phone" overlay
  (iOS does not support orientation lock for web apps).
- Add-to-home-screen: Android `beforeinstallprompt`; iOS a one-time hint explaining Share,
  then Add to Home Screen. Both languages.
- A script generates a printable QR code of the deployed URL (PNG and SVG) for a gift card.

## Verification: what agents check, what humans check
- **CI on every PR:** typecheck, lint, unit tests (core against trace fixtures), Playwright
  tests in headless Chromium with `--use-fake-device-for-media-stream`,
  `--use-file-for-fake-video-capture` (`.mjpeg` preferred; `.y4m` is uncompressed and huge)
  and `--use-file-for-fake-audio-capture` (`.wav`), using a short committed clip (under 10 s,
  low resolution) of a real tap sequence, build, the no-network assertion, the i18n key
  check. Deploy on `main`.
  - Chromium plays the fake video and audio files independently and loops them, so their
    relative timing is not reliable. The Playwright tests are pipeline smoke tests (frames
    arrive, landmarks come back, onsets fire, nothing touches the network). Fusion and timing
    correctness is asserted in Vitest against trace fixtures only.
- **Human checkpoints** at the end of each milestone, following `docs/device-test.md`:
  - Devices: an iPhone 12 or newer in Safari and as an installed PWA; one mid-range Android.
  - Protocol: run the listed drills with the trace toggle on, film one session at 240 fps
    slow-motion with the phone's screen or speaker and the hand in frame, fill the result
    template (device, OS version, measured fps, detected touches out of 20, phantom touches at
    rest, a table of slow-motion time vs app time for 10 reps), attach the trace and open an
    issue per defect.
  - Agents add every returned trace to `fixtures/` with a one-line description and write the
    regression test that reproduces the reported defect before fixing it.

## Build order (each milestone ends with a human checkpoint before the next starts)
1. **M1 - Desk mode MVP (risk first).** Hands are close and large, lighting is controlled,
   the cue is on the same device, a desk tap is a clean sound, no room setup.
   - Repo scaffold: Vite + Preact + TypeScript, Vitest, Playwright, Biome, CI, Pages deploy,
     `AGENTS.md`, `docs/decisions.md`, `docs/device-test.md`.
   - Front camera preview, tap-to-mark calibration of 4 targets and 2 home pads.
   - Two-hands-on-pads start with false-start and anticipation detection.
   - Random mode with the spatial screen cue.
   - Audio-vision fusion, timing model, reaction-time logging.
   - Session trace export.
   - Minimal results screen (last session: median, best, accuracy).
   - Checkpoint questions: fps, detection rate, phantom rate, slow-motion timing error, the
     combined visual-cue offset (`visualOffsetMs`, display plus microphone input latency), the
     vision offset (`visionOffsetMs`), whether `captureTime` is available,
     whether all four arc targets and both pads are in frame in landscape, speaker loudness with the microphone open, whether an installed
     PWA re-prompts permissions. **Do not start M2 until detection is reliable and timing is
     within +-50 ms.**
2. **M2 - Usable app.** Session settings, full results and history, IndexedDB, PWA install and
   offline, Focus and Sequence in Desk mode, audio-cue option with results per cue type.
3. **M3 - Wall profiles.** Starts with a one-day spike: does hand tracking hold at 2-2.5 m on
   the test phone at 15 fps or better, with and without the target-band crop? Then Simple and
   Tripod profiles (back camera, audio cues), Home Base, presets. Reuse the M1 pipeline; only
   camera, calibration and cue differ.
4. **M4 - Polish.** Polish and English throughout, number clips, personal bests and progress,
   rounds, backup/restore, CSV export, QR script, mascot animation.
5. **Stretch.** Audio-only mode, hand rule, two-player, automatic target detection.
   - **Quick test:** a 30-second tap-the-screen reaction test with no camera and no setup,
     using touch event timestamps. Tracked separately from the drills (it measures perception
     and decision, with almost no arm movement). About a day of work. **If M1 is at risk for
     the first player's deadline, build this first** as a working v0 to ship on time.

## Non-goals
- Accounts, cloud sync, social features, App Store or native builds.
- Court or outdoor use (floor markers, full-body tracking).
- Locating sound with multiple microphones. Browsers give one processed mono stream, and iOS
  Safari does not capture stereo. Audio is for timing only.

## Acceptance criteria
- 20 fps or more on an iPhone 12 or newer and on a mid-range Android phone.
- Over 20 deliberate touches: at least 95% detected, no phantom touches with hands at rest, no
  onset accepted from the app's own cue sound.
- Reaction times within +-50 ms of the slow-motion reference for **audio-timed reps in every
  profile**, and for vision-only reps in Tripod and Desk. Simple vision-only reps are reported
  but not gated (head-on vision cannot meet +-50 ms; those reps are flagged "lower
  precision"). Visual-cue times are compared after the `visualOffsetMs` correction and
  vision-only times after the `visionOffsetMs` correction.
- Works offline after the first load.
- No network request after load (CI-tested).
- CSV export opens cleanly in Excel and Google Sheets in both locales.
- Every milestone's device-test result is recorded in the repo.

## Deliverables
- Public repo with README (setup, deployment, calibration), `AGENTS.md`, `docs/brief.md`
  (this file), `docs/decisions.md`, `docs/device-test.md`, `THIRD_PARTY_NOTICES.md`.
- A deployed GitHub Pages URL.
