# Interface — 60-second product demo

A local, editable HyperFrames product walkthrough, rendered at 1920×1080 / 30 fps with English narration (Kokoro `af_heart`). Real screenshots and browser footage come from the bundled product fixture. The footage and eight-case result are labeled as scripted fixture evidence, not an independent Codex success rate.

## Deliverables

- `renders/video.mp4` — finished narrated demo, 60 seconds.
- `snapshots/contact-sheet.jpg` — scene and cut review sheet.
- `index.html` and `compositions/frames/` — editable HyperFrames composition.
- `SCRIPT.md`, `STORYBOARD.md`, `frame.md` — narration, shot plan, and visual design.
- `timing.json` — exact scene starts and durations.
- `check.json` — final lint, browser, layout, motion, and contrast results.

## Chapters

| Start | Feature |
| --- | --- |
| 0:00 | From a user goal to inspectable evidence |
| 0:06 | Approved task goals and private verification |
| 0:14 | Codex controls and recorded fixture flow |
| 0:22 | Screenshots, event timeline, checks, reports and clips |
| 0:32 | Approved exploration boundaries and case accounting |
| 0:44 | Browser profiles, budgets, retries and local triggers |
| 0:54 | Closing |

## Preview and render

Run from this directory. The package pins HyperFrames 0.8.75. FFmpeg and FFprobe are supplied as local development dependencies.

```bash
npm install
PATH="$PWD/.tools/bin:$PATH" npx hyperframes@0.8.75 preview --background --port 4320
PATH="$PWD/.tools/bin:$PATH" npm run check
PATH="$PWD/.tools/bin:$PATH" npm run render -- --quality delivery --fps 30 --output renders/video.mp4
```

Studio: http://localhost:4320/#project/interface-demo

No hosted deployment, paid TTS, music generation, or new Codex model run was needed for this video. Model and package downloads require network access on a fresh machine; all final media assets are included locally.

The animation uses the camera-settle/focus pattern from the HyperFrames `ui-focus-zoom` registry component, adapted for the captured product panels. Intentional image crops are marked on the individual images. All motion is seek-safe GSAP; audio and video playback remain owned by HyperFrames.
