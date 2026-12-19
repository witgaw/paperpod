# Decision log

One short entry per decision: context, decision, consequences. Add an entry whenever a choice
in `docs/brief.md` is changed or a gap in it is filled. Newest last.

## 1. Correct vision timestamps with a measured per-device offset

- **Context:** `requestVideoFrameCallback` `presentationTime` is when a frame reached the
  compositor, not when it was captured. Camera pipeline latency (commonly 30-100 ms) and frame
  spacing (a touch is seen 0-1 frame late) make every vision timestamp late by a large,
  device-dependent amount. Uncorrected, vision-only reps cannot meet +-50 ms and the fusion
  window is skewed.
- **Decision:** Stamp frames with `captureTime` where available, else `presentationTime`, and
  record which. Store a per-device `visionOffsetMs`, the median of (vision touch timestamp -
  matched audio onset timestamp) computed from a trace, and subtract it from vision timestamps
  before fusion and vision-only timing. Keep raw and corrected values. It is defined against
  the audio onset rather than slow-motion video because slow-motion times are measured from
  the cue, not on the app clock, while the audio onset is on the app clock and is itself
  calibrated by `visualOffsetMs`.
- **Consequences:** One more per-device setting and one more checkpoint measurement. The
  vision-only +-50 ms gate is judged after correction.

## 2. Anticipation rule uses corrected reaction times

- **Context:** The brief did not say whether the 100 ms "too early" threshold applies before
  or after the visual and vision offsets, which together can be 100 ms or more.
- **Decision:** Apply it to the corrected reaction time.
- **Consequences:** A device's constant bias cannot hide an anticipation or flag a genuine
  reaction as one. Before offsets are measured (default 0) the rule is lenient.

## 3. Desk mode: home pads take priority over target zones

- **Context:** In Desk mode the camera is a few centimetres above the desk. Seen from there,
  the far home pads sit just above the near targets in the image, so a resting hand's
  fingertips can fall inside a target zone and trigger a false start or phantom touch.
- **Decision:** While a hand's palm centre is on its pad, none of its contact points count
  as being in a target zone. Calibration warns when pad and target zones overlap.
- **Consequences:** Zone resolution in `src/core` has a pad-first step. A touch made with
  the palm still on the pad cannot be detected, which is not a realistic movement anyway.

## 4. Desk mode: the phone is upright, not leaned back, and the arc is centred on the camera

- **Context:** Leaning the phone back tilts the front camera away from the desk surface. In
  landscape the front camera is at one end of the phone.
- **Decision:** The setup card says "upright or leaned back only slightly" and centres the
  layout diagram on the camera position.
- **Consequences:** The screen bands are slightly offset from the physical targets. This does
  not matter for a spatial cue, and the checkpoint confirms framing.

## 5. Desk hand rule uses pad identity, not MediaPipe handedness

- **Context:** MediaPipe handedness is about 90% reliable and flipped by the mirrored preview.
  Desk mode already identifies each hand by the pad it starts on.
- **Decision:** In Desk mode, track the hand from its pad through the rep and use that
  identity for the hand rule. The wall profiles still use MediaPipe handedness.
- **Consequences:** Desk hand rule is more reliable. Needs frame-to-frame hand association
  (nearest to previous position) in `src/core`.

## 6. Browser tests are smoke tests; timing is tested against traces

- **Context:** Chromium plays the fake camera and fake microphone files independently and
  loops them, so their relative timing in a headless test is not reliable.
- **Decision:** Playwright tests check the pipeline runs (frames, landmarks, onsets, no
  network). Fusion and timing correctness is asserted only in Vitest against trace fixtures.
- **Consequences:** Trace fixtures are the source of truth for timing behaviour.

## 7. Compact, versioned trace format

- **Context:** A 2-minute session with two hands at 30 fps is several MB of naive JSON, and
  traces are committed as fixtures.
- **Decision:** Versioned schema; landmarks as flat number arrays; coordinates rounded to
  4 decimal places, times to 0.1 ms.
- **Consequences:** Readers must check the version. Rounding is far below landmark jitter.

## 8. Fusion considers onsets from t0, not t0 + 100 ms

- **Context:** The brief's touch rule looks for onsets in [t0 + 100 ms, t0 + timeout]. An
  anticipated tap at t0 + 50 ms would then be ignored and the rep would fall back to a later
  vision timestamp, hiding the anticipation.
- **Decision:** `fuseTouch` considers onsets from t0. The anticipation rule (corrected reaction
  time under 100 ms is "too early") is applied to its result by the caller.
- **Consequences:** Anticipations are caught by the precise audio timing. Cue-sound blanking
  stays the job of the onset detector, upstream of fusion.

## 9. The first frame after a palm leaves a pad cannot start a vision touch

- **Context:** With pads taking priority (entry 3), a fingertip can rest inside a target zone
  while the palm is on the pad. When the palm lifts off, that fingertip still has near-zero
  speed and would confirm a touch on the target before the hand has moved toward anything.
- **Decision:** A hand whose palm was on a pad in its previous frame cannot start a touch run
  in the current frame.
- **Consequences:** Vision-only touches straight off a pad are stamped one frame later. Audio
  timed touches are unaffected.

## 10. A resting hand keeps its zone when its points sit in two zones

- **Context:** The direction tie-break needs motion. A hand resting on the boundary between two
  zones has none, and a fallback by contact count can flip zones frame to frame on jitter,
  breaking the run of consecutive frames.
- **Decision:** With no usable motion, the hand stays in the zone it was in on its previous
  frame; only a hand with no previous zone falls back to the zone holding the most contact
  points. Direction is measured from the hand's current position toward each zone centre.
- **Consequences:** Zone choice is stable at rest and follows the approach direction in motion.

## 11. Desk false starts survive tracker identity loss

- **Context:** A fast reach can move a hand further in one frame than the tracker's jump limit
  (0.3 frame heights, roughly 10 cm at 30 fps on a desk), so the pad hand's track vanishes and
  a new track appears. Treated as a dropout, a jumped-gun reach would silently disarm instead
  of showing "too early".
- **Decision:** While armed, a pad hand that is not seen in a frame where an unknown hand is
  visible off both pads counts as having left its pad. A pad hand that is simply not seen for
  longer than the tracker bridges (250 ms) disarms the rep without a false start, and it
  re-arms when both hands are back and still.
- **Consequences:** Occlusion and detector dropouts do not punish the player; fast false starts
  are still caught. A rep is judged on the hands that armed it.

## 12. MediaPipe WASM comes from the npm package; only the model is committed

- **Context:** The brief says to self-host the MediaPipe model and WASM files in the repo. The
  WASM runtime is about 15 MB and ships inside `@mediapipe/tasks-vision`, whose JS API must
  match it exactly. The model is not on npm.
- **Decision:** A Vite plugin copies the WASM runtime from `node_modules` into the build at
  `mediapipe/wasm/` and serves it in dev. The model is committed under `public/models/` with
  its SHA-256 in `THIRD_PARTY_NOTICES.md`. The package is pinned to an exact version.
- **Consequences:** Same runtime behaviour (everything from the app's origin, no CDN), no
  15 MB binary in git history per upgrade, and API and runtime cannot drift apart. Upgrading
  MediaPipe is a `package.json` change plus checking the model still loads.

## 13. A Content-Security-Policy enforces "no network after load"

- **Context:** MediaPipe Tasks posts usage metrics to `odml.pa.googleapis.com` and has no
  option to turn this off (its README puts obtaining user consent on the app). The browser
  test's no-foreign-requests check caught it. The brief allows no network requests after the
  first load and no analytics.
- **Decision:** The production build carries a CSP meta tag with `connect-src 'self'` (and
  `default-src 'self'`, `script-src 'self' 'wasm-unsafe-eval'` for the WASM runtime), so the
  browser blocks any request to another host from any library. The browser tests check the
  policy blocks a cross-origin fetch, and the no-foreign-requests check runs on every test.
- **Consequences:** No metrics leave the device. A library that needs a CDN or remote config
  fails loudly instead of silently phoning home. `'wasm-unsafe-eval'` needs Safari 16 or newer,
  which every iPhone the brief targets (12 or newer) can run. The dev server runs without the
  policy, so check network behaviour against a build (`npm run build && npm run preview`).

## 14. Discarded reps do not count toward the session

- **Context:** The brief discards false starts and anticipations ("too early") but does not say
  whether they use up one of the session's reps. If they do, a jumpy session ends with fewer
  reaction times than configured.
- **Decision:** A session runs until it has the configured number of judged reps (hit, wrong
  target or timeout), with at most twice that many attempts so it always ends. Targets are
  drawn from a seeded generator, never the same target twice in a row.
- **Consequences:** Session medians always rest on the configured number of reps unless the
  player keeps jumping the gun. The seed and the drawn targets and delays are in the trace.
  With only two targets, repeats are allowed: forbidding them would make the sequence strictly
  alternate.

## 15. Laptop profile: upright laptop, hit the desk left or right

- **Context:** Desk mode needs targets placed, a phone propped at the right angle and a
  calibration. An upright laptop is the quickest setup there is, and its webcam sees raised
  hands well, but it cannot see the desk beside the laptop.
- **Decision:** Add a Laptop profile. Both hands raised and still arm the rep; the cue lights
  the left or right half of the screen; the player hits the desk on that side. The microphone
  times the hit and the side is the direction the hand moved from its start, so the hit can be
  out of view. Built before the Desk calibration screen because it needs no calibration and
  shares the drill and results screens.
- **Cues per hand:** the cue names a hand and a side. "Simple" calls each hand to its own
  side (2 cues); "cross" calls either hand to either side (4 cues, including cross-body
  reaches). Hands are named by start position. After the cue, if one started hand disappears
  while one unknown hand appears, they are taken to be the same hand, so a cross-body sweep too
  fast for the tracker keeps its identity.
- **Consequences:** At most four targets. Without a heard hit there is no time, only a side. Timing
  precision equals the audio-timed Desk reps. Personal bests are kept per profile.

## 16. Decisions wait for frames, not for the wall clock

- **Context:** Frames are stamped with their capture time but reach the core after camera and
  inference latency, tens to hundreds of ms later. The reps decided a window ("250 ms after the
  onset", "the time limit") once the wall clock had passed it, with whatever frames had arrived.
  Mid-window hits recovered, because undecided onsets are re-checked on every frame, but a hit
  just inside the time limit on a slow device was judged a timeout before the frames showing
  it arrived.
- **Decision:** A window is decided once a frame stamped at or after its end (corrected by
  `visionOffsetMs`) has arrived, or one second after its end by the wall clock if the camera
  stalls (`src/core/settle.ts`). Both Desk and Laptop reps use it.
- **Consequences:** Results appear one frame latency later, which the player does not notice.
  A stalled camera delays a decision by at most a second.

## 17. Tap check: a loudness threshold from the player's own hits

- **Context:** The onset detector accepts any sharp sound 20 times above the background noise.
  Close to the microphone that includes quiet sounds that are not hits, such as scratching
  your head. The vision gate rejects most of them, but in Laptop mode a sound counts once a
  hand is out at a side, so a scratch while reaching could be timed as the hit.
- **Decision:** Setup offers a tap check: the player hits each spot once, as hard as in the
  drill. Sessions then ignore onsets quieter than 0.3 of the quietest check hit's energy ratio,
  and never lower the detector's own threshold (`src/core/sensitivity.ts`). The threshold is
  stored per profile with the settings; saving a new Desk layout clears it, because hit
  loudness depends on where the targets and the phone are. It is applied in the session, not
  the worklet, so every candidate is still recorded, and the trace stores it
  (`settings.minEnergyRatio`) so a replay applies the same filter. The brief asked for the
  noise floor to be stored as well; the energy ratio is already relative to the adaptive floor,
  so the floor at check time is not needed.
- **Consequences:** The check is optional; without it every accepted onset counts, as before.
  A hit much softer than in the check (under 0.3 of it) is missed and the rep is judged on
  vision alone, without a time.

## 18. Offline: a generated, cache-first service worker

- **Context:** The app must work offline after the first load (brief: hosting, acceptance).
  It is a single page plus about 20 MB of MediaPipe runtime and model that never change
  between visits unless a build changes them.
- **Decision:** A build plugin (`vite.config.ts`) writes `sw.js` with the list of every built
  and public file and a cache name from a hash of their contents. The worker precaches the list
  on install, serves every same-origin GET cache first (navigations get the cached page), and on
  activation deletes older paperpod caches. It takes over at once (`skipWaiting`,
  `clients.claim`). No Workbox: the worker is about 40 lines and adds nothing to ship or
  record in the notices. Cache lookups ignore `Vary`, because a static host may vary on
  `Origin` and module scripts are fetched in CORS mode.
- **Consequences:** After a deploy the open page keeps running the old build; the browser
  installs the new worker in the background and the next launch runs the new build. The first
  visit downloads everything once, including the model, even if the player only looks at the
  home screen. The service worker is registered in production builds only; the dev server
  runs without it.

## 19. Quicker pacing, and less sideways travel for a hand that left the view

- **Context:** In play, reps felt slow and some Laptop hits were not counted. Between two cues
  the player waited for a 1.2 s pause, 0.5 s of stillness and a 1.5-4 s random delay, and a
  missed hit cost a 3 s time limit: 4-6 s per rep. In Laptop mode a hit on the desk takes the
  hand down and out of the picture, often before it has moved the 10% of the frame width
  needed to name a side, so the heard hit was dropped.
- **Decision:** Defaults are now a 1-2.5 s random delay, a 2 s time limit, 0.3 s of stillness to
  arm and a 0.6 s pause after a result; the result stays on screen until the next cue, so the
  shorter pause costs no reading time. Settings are stored under a new key, so saved settings
  from the old defaults do not carry over. A Laptop hand not seen for 100 ms has left the view
  and needs only 3% of the frame width sideways to name a side; a hand still in view needs
  10% as before, so wobbles are still ignored.
- **Consequences:** About 2-3 s per rep. A hand that drops out of view after a small sideways
  twitch, while a sound is heard, can be taken as a hit on that side; the cross-check is that
  a sound with both hands visible and near their starts is still ignored.

## 20. Laptop drill score and high scores

- **Context:** The drill reported times and accuracy only, which made it feel like a test
  rather than a game. The brief's personal bests (median time per mode) are the honest measure
  but change rarely.
- **Decision:** Each Laptop rep earns points (`src/core/score.ts`): a correct hit 100 × 150 ms
  / reaction time, capped at 100 for 150 ms or faster, so points are proportional to speed
  and the hard-won milliseconds at the fast end pay most; a correct side with no hit heard 10;
  wrong 0; too early or a false start -50. Correct hits in a row multiply their points by 1.1,
  1.2 and so on up to 2; anything else ends the streak. During the drill each result
  launches a points bubble into the total and a streak badge grows. High scores
  (`src/core/highScores.ts`) keep the top 5 per target set and rep count, since longer
  sessions add up to more, plus the best median time, on the device only. A session counts
  only if it was played to the end with at least 10 reps, a time limit of at most 2 s and at
  most 20% of reps without a time, so a short or lenient setup cannot fill the table.
- **Consequences:** Scores are only fair while hits are detected reliably; a missed detection
  costs the player points and the streak. The median-time record stays alongside the score.

## 21. Laptop reps arm on sight; no "hold still" step

- **Context:** Each Laptop rep armed only after both hands had been in view and still for a
  while, and only then started the random delay. After a hit the hands swing back up, tracking
  jitters and briefly drops out, and every movement restarted the stillness timer, so the
  player spent much of the session waiting on "raise your hands and hold still". It broke the
  flow of play.
- **Decision:** A rep arms as soon as both hands are in view, and the random delay starts at
  once; the delay is the settling time. Sides are measured from where each hand was when the
  cue appeared, not where it was at arming, so settling drift does not count. Before the cue,
  a false start is a palm moving more than 6% of the frame width sideways within 200 ms,
  judged only on positions from 0.4 s after arming; vertical movement and slow drift are
  settling. If tracks change before the cue while both hands are in view, the hands are named
  again by position; a hand gone for longer than the tracker bridges disarms the rep.
- **Consequences:** Reps follow each other with only the random delay between them. A false
  start in the first 0.4 s after the hands reappear, or a slow creep toward a side before the
  cue, is not caught; the minimum delay of 1 s keeps the cue well clear of the settling
  window. A hand that leaves the view before the cue without being seen to move fast
  disarms the rep instead of costing a false start.

## 22. The service worker fetches past the HTTP cache when it installs

- **Context:** After an update the app showed a blank page. The service worker's install step
  fetched its files through the browser's HTTP cache, and GitHub Pages allows browsers to keep
  files for ten minutes. A new worker could store the previous build's `index.html` beside
  the new build's scripts, delete the previous cache on activation, and then serve a page
  whose scripts no longer exist on the server.
- **Decision:** The install step requests every file with `cache: "reload"`, so each cached
  file comes from the server and belongs to the build the worker was generated for.
- **Consequences:** Installing an update costs a full download of every file, including the
  hand model, even when the HTTP cache holds a current copy. Updates are rare, so this is
  accepted.

## 23. A hand brought straight down hits its own side

- **Context:** Players often hit the desk beside the laptop by bringing a hand straight down,
  with little sideways travel. Only sideways movement named a side, so these hits were
  ignored.
- **Decision:** If no hand moved far enough sideways, the hand that dropped furthest names
  its own side: at least 20% of the frame height while in view, or 6% for a hand that then
  left the view. A drop does not count if the hand also drifted toward the other side by half
  the sideways threshold or more. A sideways move, when there is one, still decides.
- **Consequences:** Straight-down hits register in Simple, and in Cross when the call is the
  hand's own side. A crossing hit still needs sideways travel. A hand lowered at the moment of
  an unrelated sound after the cue now counts as a hit to its own side.
