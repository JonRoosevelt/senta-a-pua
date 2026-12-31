# Campaign scenes

Add a slide in [briefingScript.ts](src/ui/briefingScript.ts). Use `template: 'cutscene'` for a story and `template: 'briefing'` for orders. Only a briefing can reveal launch. A map can appear in either. Keep chapter transitions, skips and saves in the existing flow owner.

Give each slide a unique ID, a still image, a place and date when known, and an authored duration in seconds. Use `CAST` for spoken lines. Time complete cues to the recording. Aim for 1.5 seconds or longer and about 15 characters per second. Split at recorded clauses. Leave wrapping to the frame. For silent beats set audio to an empty string and keep the full duration. Optional silent video uses the still as fallback.

Give maps a `tacticalKey` with a `title` and instruction `lines`. Compact screens show one line per cue in order. If lines outnumber cues, they share the slide duration equally. Set `byCue` to zero-based line indices when cues repeat or skip a line. Include the route in `imageAlt`. LER includes every distinct description and instruction. Keep gestures inside the picture and drive them from passage time. Use the shared frame and caption strip for new entries. Keep live steering and radio on the flight HUD. Once steering ends at Suzzara, REPETIR replays the impact from the original aircraft position.

Run `npm test -- --maxWorkers=1 --minWorkers=1 tests/campaignFrame.test.ts` from web. Include any new adapter in the passage list. Check the first cue, quiet gaps, pause, replay, skip and launch at compact landscape sizes with enlarged text.
