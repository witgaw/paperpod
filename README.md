# paperpod

A reaction trainer that runs in the browser. Stick a few paper targets on a desk or a wall,
prop up a phone, and the app cues a target, detects the touch with the camera and microphone,
and records the reaction time. Everything stays on the phone; the app makes no network
requests after it loads.

Status: early development. See `docs/brief.md` for scope and milestones.

What works today:

- **Laptop drill:** stand a laptop up, raise both hands, and hit the desk on the side the
  arrow points to, with the hand it appears over. Simple (each hand to its own side) or Cross
  (either hand to either side). Results with median, best and accuracy, and a session trace
  export.
- **Debug:** camera preview with hand landmarks, frame rate, frame clock and a live log of
  sounds the microphone picks up, for device testing.

## Development

```sh
npm ci
npm run dev
```

See `AGENTS.md` for all commands, the source layout and contribution rules.

## Deployment

Every push to `main` runs CI and deploys to GitHub Pages at
https://witgaw.github.io/paperpod/. The build reads its base path from `BASE_PATH` (default
`/`), so the same code can be served from a custom domain.

## Licence

Code: MIT (see `LICENSE`). Third-party components: see `THIRD_PARTY_NOTICES.md`.
