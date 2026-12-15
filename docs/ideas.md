# Ideas

Ideas outside the brief's scope, kept so they are not lost. Not scheduled. Moving one into
scope is a change to `docs/brief.md` and an entry in `docs/decisions.md`.

## potbang: a rhythm game on kitchen pots

A drumming game for players without a drum kit: a few pots and pans become the kit, the phone
listens, and the game scores the player against drum lines of royalty-free songs. A separate
app that would share paperpod's core (onset detection, clock mapping, zone calibration).
Original in name and look; it must not resemble any existing rhythm game's branding or note
display.

### How it would work

- **Headphones only.** The music plays in headphones, so the microphone hears only the pots.
  With a speaker, the song's own drums would reach the microphone and have to be separated
  from the player's hits.
- **Timing** from paperpod's onset detector (about 1 ms), far inside a rhythm game's scoring
  windows (typically +-30-50 ms for the best grade).
- **Which pot was hit**, two options that can back each other up:
  - *Sound:* pots of different sizes ring at clearly different pitches. Calibration is "hit
    each pot five times"; the game stores each pot's spectrum and matches every hit to the
    nearest. Works without a camera, so the phone can lie on the floor.
  - *Camera:* one zone per pot, as in paperpod's Desk calibration, with the audio-timed touch
    rule.
- **Latency calibration by tapping along.** The microphone cannot hear headphones, so the
  output latency cannot be measured with a click. Instead the player taps along to a beat for
  10-20 beats and the mean offset becomes the correction (it includes the player's own
  habit). Wired headphones have a small, stable latency; Bluetooth adds 150-300 ms, usually
  stable within a session, so recalibrate when the headphones change.
  `AudioContext.outputLatency` can serve as a first guess.
- **Content:** royalty-free songs (CC0 or CC-BY) with drum charts, for example songs that ship
  MIDI drum tracks, or simple generated patterns. Sourcing and charting songs is likely more
  work than the code.

### First step

An experiment on paperpod's debug screen: show each hit's spectrum and check whether three or
four ordinary kitchen pots can be told apart reliably by sound alone. If they can, potbang has
a basis.

### Open questions

- Is the name free? Check app stores and GitHub before committing to it.
- Scoring model: grades per hit, streaks, a per-song score.
- Age range and difficulty levels.

### Kick drum

A foot stomp on the floor, or a kick on a cardboard box, is a low, dull thump: most of its
energy sits well below a pot's ring. With pots told apart by spectrum, the kick is one more
class in the same calibration ("stomp five times"). A phone lying on the floor also picks up
the stomp through the floor, which makes it louder relative to the pots. Detecting the foot
by camera would need a pose model (ankles), not the hand model, so sound is the simpler path.
