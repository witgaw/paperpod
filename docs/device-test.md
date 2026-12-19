# Device test protocol

Agents cannot run the app on a phone, so each milestone ends with this human checkpoint. The
results decide whether the next milestone starts. Record every run in the repo (see Recording
results) and open one issue per defect with the session trace attached.

## Devices

- An iPhone 12 or newer: once in Safari, once installed to the home screen.
- One mid-range Android phone in Chrome.

Run the full protocol on each.

## Before you start

- Open the deployed app at https://witgaw.github.io/paperpod/ (or the URL given in the
  milestone issue) and check the version shown in the debug panel matches the commit under
  test.
- Turn screen brightness up and silent mode off.
- In the debug panel, switch the **session trace** on. Each session then produces a JSON
  trace you can export through the share sheet. Traces contain numbers only, no video or
  audio.
- Have a second phone or camera that films at 240 fps slow motion.

## Laptop mode (quick check)

Desktop Chrome or Safari on a laptop, or a tablet standing upright.

1. Open the app, choose **Laptop drill**, keep **Simple**, set **Reps** to 10, tap **Start**.
   Allow camera and microphone.
2. Sit about an arm's length from the screen and raise both hands, palms toward the camera, so
   "Hands seen: 2" shows at the bottom. The rep arms as soon as both hands are in view; no
   need to hold still.
3. When the arrow appears, hit the desk on that side with the hand it appears over. Hits can
   be out of view.
4. Note: did every hit register with a time? Any "No hit heard"? Any "Too early" you did not
   cause? Any wrong side or wrong hand?
5. Repeat with **Cross** (either hand to either side).
6. **Tap check.** In setup, tap **Check taps** and hit the desk once on each side, as hard as
   in the drill. Note the numbers shown. Then scratch your head, click the trackpad and type a
   little: do any of those appear in the list, and with what numbers? Tap **Use these hits**
   and run another session; note any hit that lost its time.
7. On the results screen, tap **Export session trace** and attach the file to an issue.

## Install and offline (quick check)

1. Open the app once online and wait a minute: the first visit downloads about 20 MB (the
   hand model and its runtime) in the background.
2. Install it: Android Chrome, menu, **Install app** or **Add to Home screen**; iOS Safari,
   Share, **Add to Home Screen**. Is the icon the mole?
3. Turn on airplane mode and open the installed app. Does it start? Does **Debug**, **Start**
   find hands? Does a Laptop or Desk session run?
4. Were camera and microphone permissions asked again on the installed app's launch?

## M1: Desk mode

### Setup

1. Prop the phone in landscape, upright or leaned back only slightly, at the far edge of the
   desk, screen facing you.
2. Lay out four targets on an arc about 30-40 cm in front of the phone's front camera, spread
   about 20 cm either side of it, and two home pads about 45-55 cm from the phone, shoulder
   width apart.
3. Calibrate: tap the four targets in order on the preview, then the two pads. Rest both
   hands on the pads: each pad should light up and "Hands on pads" read 2 / 2. If not, move
   the pad zones (Undo, then tap again) to where your palms actually are.
4. Note any calibration warning (target not visible, zone too small, pad and target zones
   overlapping).
5. Tap check: tap **Check taps** and hit each target once, as hard as in the drill, then
   **Use these hits**.

### Measurements

Do these in order. Keep the trace toggle on throughout and export a trace after each session.

1. **Framing.** Are all four targets and both pads in the preview? If not, how far did you
   have to move them?
2. **Permissions.** Close and relaunch the app (installed PWA: swipe it away and reopen).
   Was the camera and microphone permission asked again? Did the configured session survive?
3. **Frame rate.** Read the fps from the debug panel during a session, hands moving.
4. **Clock source.** Read from the debug panel whether frames are stamped with
   `captureTime` or `presentationTime`.
5. **Detection.** One Random session of 20 reps. Touch each cued target deliberately. Count
   how many touches the app detected and how many it attributed to the wrong target.
6. **Phantoms at rest.** Start a session and keep both hands still on the pads through
   10 cues without touching anything. Then repeat with hands in your lap. Count any touch
   the app records.
7. **Own sound.** During the countdown beeps, did the app accept any onset (debug panel
   onset log, or the trace)?
8. **Speaker loudness.** With the microphone open, are the countdown beeps clearly audible
   at arm's length? Compare with the same beeps with the microphone denied, if possible.
9. **Slow-motion timing.** Film one Random session of 20 reps at 240 fps with the phone's
   screen and your hand both in frame. For each rep, find the first frame where the cued band
   lights up and the first frame where the hand contacts the target. Slow-motion reaction
   time = (contact frame - light frame) / 240 * 1000 ms. Read the app's raw reaction time for
   the same rep from the results list or the trace.
   - Reps 1-10 measure the offset: `visualOffsetMs` = median of (app raw time - slow-motion
     time). Enter it in advanced settings.
   - Reps 11-20 check it: error = (app raw time - `visualOffsetMs`) - slow-motion time.
     Gate: every error within +-50 ms. Using separate reps for the offset and the check
     keeps the check honest.
10. **Vision offset.** No measurement needed: the agent computes `visionOffsetMs` from the
    traces. Attach them all.

### Gate for M2

Detection at least 19 of 20, no phantom touches, no onset accepted from the app's own
sound, and every slow-motion error in reps 11-20 within +-50 ms.

## Recording results

Copy the template below to `docs/device-tests/<milestone>-<device>-<yyyy-mm-dd>.md`, fill it
in, and put the exported traces in `fixtures/` with the same base name plus a suffix
(`-detection.json`, `-slowmo.json`, ...). Do not commit the slow-motion video.

```markdown
# <milestone> device test: <device model>

- Date:
- Device and OS version:
- Browser / installed PWA:
- App version (commit):
- Traces: fixtures/<base name>-*.json

| Check | Result |
|---|---|
| All targets and pads in frame | yes / no (notes) |
| Permissions re-prompted on relaunch | yes / no |
| Session survived relaunch | yes / no |
| Frame rate (fps) | |
| Frame clock source | captureTime / presentationTime |
| Detected touches | x / 20 |
| Wrong target | x |
| Phantom touches, hands on pads | x / 10 cues |
| Phantom touches, hands in lap | x / 10 cues |
| Onsets accepted from own sound | x |
| Beeps audible with microphone open | yes / no (notes) |
| visualOffsetMs (median, reps 1-10) | |

## Slow-motion timing

| Rep | Slow-motion (ms) | App raw (ms) | Error after offset (ms) |
|---|---|---|---|
| 1 | | | (offset rep) |
| ... | | | |
| 11 | | | |
| ... | | | |
| 20 | | | |

## Defects

- #<issue> <one line>

## Notes
```
