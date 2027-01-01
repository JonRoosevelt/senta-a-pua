# December memory

OpenAI imagegen, 22 December 2026. Both images use project references. No external stock. License review pending. The family biography records the meeting at Maceió. Faces, clothing, ship and waterfront are imagined.

- `web/public/briefing/segunda/boarding.webp` shows Ramos making room for Peixoto on an unnamed steamer. The gouache references were the roots, Realengo and training illustrations and Theo’s trainer. The second pass added sky for captions. The export uses the lower center 1360 × 680 crop.
- `web/public/briefing/segunda/wake.webp` uses the boarding painting as reference. The boys watch the wake from the teak rail. The export uses the entire 1774 × 887 painting.

Both exports are opaque sRGB WebP at 2048 × 1024, quality 90. Masters and references live in the project archive under concepts/segunda/peixoto.

## Pisa

- `web/public/briefing/segunda/pisa.webp` is a 1664 × 936 WebP from the centered 16:9 PNG master `pisa.png`. Luz used OpenAI ImageGen to illustrate Ramos's 3 December 1944 diary entry about the Albergo Nettuno. The briefing room art guided the lighting. The [period flag chart](https://commons.wikimedia.org/wiki/File:Flag_of_Brazil_(1889%E2%80%931960).svg) guided the flag, whose stars are approximate. The corridor and pennant design are imagined. License and attribution review is pending.

## Observer training

Marina used OpenAI ImageGen for a fictional railway observation lesson. The Realengo illustration and storyboard served as visual comparisons. All three WebPs come from one 1024 × 1536 PNG master, `source.png`. Each crop starts at the left edge and measures 1024 × 508 pixels. Marina encoded them with cwebp at quality 78, method 6. License and attribution review is pending for all three.

- `web/public/briefing/segunda/training-01-map.webp` shows the map lesson, starting at y = 2.
- `web/public/briefing/segunda/training-02-before.webp` shows the approaching train, starting at y = 514.
- `web/public/briefing/segunda/training-03-after.webp` shows the train past the bridge, starting at y = 1026.

## Briefing and diary

- `web/public/briefing/segunda/map.svg` is the editable 594 × 594 search map. Nina drew the original from game rail coordinates. The shipped revision shows tracks on either side of the canal and omits the train and exit arrows. The final editor credit and license review remain open.
- `web/public/briefing/segunda/diary.svg` matches Nina's 594 × 594 SVG master. The text paraphrases Ramos's diary. Credit for the drawing and source is recorded here. License review is pending.

## Install icons

Caio identified the game's Senta a Pua emblem as the source for all three opaque RGB PNGs. Luz used Antigravity Nano Banana to interpret the 1944 1º GAvCa insignia for the 1024 × 1024 master `emblem_senta_a_pua.png`. Theo exported a transparent 512 × 512 badge. The exact input and conversion steps for the icons are unknown. License and attribution review remains open for all three, as does confirmation of the shield and revolver details.

- `web/public/icons/game-180.png` is the 180 × 180 Apple touch icon.
- `web/public/icons/game-192.png` is the 192 × 192 web app manifest icon.
- `web/public/icons/game-512.png` is the 512 × 512 web app manifest icon.

## Opening paintings and music

23 December 2026, `47f0f72`. License and attribution review remains open for all twelve files.

Luz used Codex imagegen with text prompts and no external artwork. The six paintings in `web/public/opening/` interpret the campaign. Aircraft markings vary between scenes. Caio encoded `pisa.webp` and `piave.webp` from the PNG originals at quality 85. Luz exported `rio.webp`, `suffolk.webp`, `ostiglia.webp` and `ritorno.webp` at quality 89. Suzzara reuses the return scene in `ritorno.webp`.

Sound generated six instrumentals. Luz edited the loops, adjusted gain and encoded the MP3s with LAME. The files in `web/public/audio/music/` match her exports byte for byte. The menu plays `menu-choro.mp3` (54.33 seconds). The march is `menu.mp3`. The remaining cues are `briefing.mp3`, `flight.mp3`, `combat.mp3` and `brazil.mp3`.

## Verona diary paintings

23 December 2026. Luz generated the three paintings in `web/public/briefing/segunda/` with OpenAI imagegen. She used the project's Inah and Realengo paintings, the Maceió study and the previous plates as references. She encoded the opaque sRGB PNGs at native size with `cwebp -q 87 -m 5`. No external stock was used. Reference rights still need review.

- `pisa.webp` (1672 × 941) shows the barracks on 3 December. The five hooks are an artistic choice. The painted flag's stars differ slightly from the reference and need historical review.
- `boarding.webp` and `wake.webp` (1774 × 887 each) show Peixoto boarding at Maceió and the boys watching the wake. The family account places Ramos at eleven and identifies the port. The faces, clothing, bags, invitation, ship and harbor details are imagined.

Luz archived the prompts, ordered references and source IDs in `.artifacts/concepts/verona-diary/README.md`.

## Earlier Verona dialogue, 23 December 2026

Luz created the Portuguese dialogue with synthetic voices. The actors' lines and gestures are dramatized. No recordings of the historical pilots were used. The campaign still uses these Peixoto, Joel and Controle recordings. The Ramos takes below belong to the earlier cut. Model output rights still need review.

- In `web/public/audio/memory/segunda/`, Kokoro v1.0 blends pm_alex and am_onyx equally for adult Ramos. The four dry takes are `ramos-wing.mp3`, `ramos-field.mp3`, `ramos-boarding.mp3` and `ramos-friendship.mp3` at speed 0.98. The answer is `ramos-return-radio.mp3` at 0.99.
- MLX VoxCPM2 4-bit used synthetic cadet D references for `peixoto-seat.mp3`, `ramos-side.mp3` and `peixoto-turn.mp3`. The greeting combines the first 1.100 seconds of D with seat118. Lead45 and reply45 follow.
- In `web/public/audio/radio/segunda/`, Joel uses the existing `joel-sp-join-radio.mp3` and cross45 from warm0 for `joel-cross-radio.mp3`. VoxCPM2 used 10 steps and CFG 2. These and the cadet takes are 48 kHz mono at 160 kbps.
- Controle uses Kokoro im_nicola at 1.12 for `controle-east-radio.mp3` and `controle-aligned-radio.mp3`. All Kokoro files use pt-BR phonemes and 24 kHz mono at 96 kbps. Radio effects use CC0 Freesound recordings [154654](https://freesound.org/s/154654/), [447405](https://freesound.org/s/447405/) and [760245](https://freesound.org/s/760245/).

## Suzzara, 24 December 2026

Luz made three illustrations with OpenAI ImageGen using project references. The original 1672 × 941 sRGB PNGs remain in the project archive. The game uses 1280 × 720 WebPs encoded with cwebp at quality 81 in `web/public/briefing/suzzara/`.

- `07-pisa.webp` opens Ramos’s introduction. The returning fighters draw on `opening/ritorno.webp`, the ring position in `04-ruth.png` and the light in `06-afternoon.png`. Luz moved the lead fighter right and reduced its size in the second pass. The formation, colors and skyline are illustrative.
- `04-ruth.webp` shows Ramos’s hand and wedding band on the open diary. The Inah and Realengo paintings supplied the ink and paper references. The desk and gesture are imagined. The image leaves the means of delivering the news open.
- `05-horizon.webp` follows the white flash. The blast, Inah and Realengo paintings, Ruth and `01-inbound-paired-clearings.png` supplied the cockpit, paper and landscape references. The smoke, instrument panel and canal are staging.
- Luz drew `suzzara-map.svg` for both orders and the summary. The 1280 × 720 vector plate uses local shapes. The road, ditch, yard and six target centers follow the playable layout. The fields and symbol sizes are illustrative. The UI draws the rings separately.

The diary entry for 4 March 1945 informed these scenes. No independent review of reference licenses, release rights, aircraft markings or exact geography took place in this pass. Luz documented the references and staging in the project archive.

The earlier cut showed written orders. The commander now speaks over the map in two existing recordings, `web/public/audio/briefing/prologue_brief_02.mp3` and `prologue_brief_03.mp3`. The map supplies the target counts omitted from the dialogue.

Luz trimmed the Suzzara radio call in `web/public/audio/suzzara/pro_hit_blind.mp3` to the first 1.203 seconds of `web/public/audio/radio/pro_hit_blind.mp3` and added a 20 ms fade.

## Ramos across the campaign, 24 December 2026

Luz generated the original Suzzara narration in Sound and trimmed the name and Ruth takes. She extended the same fictional voice in Sound for two new endings and eight replacement takes in A Segunda Passagem. The script adapts Ramos's memories. The writers dramatized both endings for the game.

In `web/public/audio/suzzara/`, the introduction still uses `intro_01.mp3` and the first five memories use `flashback_01.mp3` through `flashback_05.mp3`. Caio joined each new ending to its original take with ffmpeg. The game plays the joined files.

- `intro_05-ruth.mp3` adds "Naquele dia, eu tinha mais um motivo pra voltar." at 7.780 seconds in `intro_05.mp3`.
- `intro_02-suffolk.mp3` adds "Uma hora de voo. E uma guerra inteira pela frente." at 6.250 seconds in `intro_02.mp3`, the sixth memory.

A Segunda Passagem uses eight new readings of the existing script in `web/public/audio/segunda/ramos/`. The Pisa briefing and diary use `02-pisa-memory-dry.mp3` and `05-ramos-diary-dry.mp3`. The memories use `ramos-wing.mp3`, `ramos-field.mp3`, `ramos-boarding.mp3` and `ramos-friendship.mp3`. The cadet answers Peixoto in `ramos-side.mp3`.

For the reply to Joel in `ramos-return-radio.mp3`, Luz kept the first 200 ms of the previous radio cut and applied the original radio processing to the new voice, including the CC0 static and squelch credited above.

## Suffolk orders and landing, 24 December 2026

Luz generated three original illustrations with OpenAI image_gen using project art. The commander, gestures, sheet and airfield details are dramatized. Use is subject to OpenAI terms and rights in the references. No new external artwork. Independent rights review pending.

The project archive keeps the original PNGs and WebP exports. Luz rejected an upward gesture because the finger crossed the chalk. The approved master in `concepts/suffolk/briefing.png` matches `concepts/suffolk/production/briefing.png` (SHA-256 `507d92524a31099d58e541e99796cccc741e1d5684525cb2953450d1dcf4baba`). The three opaque sRGB exports in `web/public/briefing/suffolk/` use cwebp quality 88 without retouching.

- `briefing.webp` and `briefing-release.webp` keep the 1672 × 941 frame. The first uses `flashback_02_roots_inah.webp`, `flashback_03_realengo.webp` and `flashback_06_suffolk.webp` from `web/public/briefing/sprint2/` in that order. The second uses only the approved master. At 8.238 seconds the game shows the lowered hand from x 0–38%, y 42–92% over the master, before cropping both to the viewport.
- `debrief.webp` uses the approved master followed by the same three diary references. The encoder resized the whole 1536 × 1024 frame to 768 × 512. The game places the flight results beside the illustration after landing.
- `route.svg` is an original schematic drawn in SVG from SUFFOLK_LAYOUT. Outbound travel runs to the right, with the Atlantic above. Positions along the course follow the game. Symbols and lateral offsets are enlarged for readability. The inset shows the direct approach to the runway after the final gate. The coast painting remains `web/public/opening/suffolk.webp`.

### Briefing prompt

Paint ONE original 16:9 horizontal full bleed 2048x1152 illustrated diary cutscene, Suffolk Army Air Field on flat Long Island, August 1944. Image 1 Inah for warm paper, dry edges and variable fine brown pen lines, image 2 Realengo for human drawing and clear daylight watercolor washes, image 3 preceding shot for continuity of airfield and plane silhouette ONLY. One coherent perspective, eye level inside shaded wooden briefing hut looking out through wide open hangar door. A close cropped mature Brazilian commander's profile at far left in plain rolled-sleeve khaki shirt, short dark side parted hair, looking right. His raised forearm leads to a beautifully observed relaxed hand, index fingertip lifting just a finger-width above the right end of one narrow pale chalk runway stripe on an otherwise empty slate board beside the open doorway. Small visible air gap and cast shadow. Stripe runs almost horizontal slightly uphill to right, matching sunlit apron beyond. Finger at x40%, y49%. Follow this gesture through door to one single fully visible parked olive drab Republic P-47 Thunderbolt on sunlit concrete, center at x65% y50%, nose right, stout radial cowling, four stopped prop blades, canopy, broad low wings, wheels down and tailwheel on ground. Plain unmarked olive paint including cowling and tail. Low distant pine line, faint timber hangar, muted blue open sky. Keep hand and entire plane in middle horizontal band between 34 and 65 percent image height. Quiet low contrast shadows below for later subtitles, quiet top corners. Intimate, restrained, lucid brown ink contours on honey paper with broken dry brush edges. NO text, letters, digits, markings, flags, insignia, symbols, diagram labels, borders, inset, collage or UI. No other people or aircraft.

### Release prompt

Edit only the hand on the slate in the attached image. His gesture has ended. The commander has withdrawn his hand DOWNWARD from the chalk line. His index finger now points horizontally to the right about 65 pixels BELOW the chalk line, near the old finger shadow. Leave a clearly visible broad band of dark empty slate separating his entire hand from the unchanged white line. Cast shadow below his fingers. Natural relaxed anatomy. Keep wrist near its original position. Do not change any other part of this picture. Keep the entire painting registered to the original with precisely the same crop, color, framing, paper, ink, dimensions, face, boards, aircraft, propeller, sky, horizon, line position and perspective. Single frame without text.

### Debrief prompt

Paint one original landscape 3:2 intimate diary illustration, full bleed. Suffolk Field, Long Island, August 1944. The pilot has stopped. A tight close-up of ONE adult right hand entering from the right, naturally gripping a sharpened ochre wooden graphite pencil, finishing ONE strong dark graphite check mark on an otherwise blank cream paper sheet resting on worn timber. The tip touches the high right end of the tick. Make the tick decisive, wide enough to read at thumbnail size, about 17 percent of the picture width, centered at x40%, y64%. Pale widely spaced horizontal ruling only. No other marks or writing. In the upper third, beyond the desk, a sunlit empty concrete runway recedes towards a low pine line, a small timber hangar left, straw grass and pale blue late summer sky. Reference 1 is the approved preceding briefing for hand anatomy, skin, Suffolk light and timber. Reference 2 Inah for honey paper texture, dry brush edges and varied fine brown ink outlines. Reference 3 Realengo for daylight wash. Reference 4 Suffolk for distant hangar only. Keep the wash loose and distant, warm umber shadows under fingers, pencil in sharp focus. One coherent perspective. No faces, aircraft, flags, insignia, letters, digits, scribbles, logos, boxes, UI, border, collage or extra props.

## Piave artwork and voices, 28 December 2026

The mission dramatizes a railway strike. Ramos's diary mentions Inah at takeoff on 12 November, page 19, and a climbing turn near Mantova on 29 November, page 22. The sources reviewed for this chapter do not confirm a November 1944 strike by the 1º GAvCa on this Piave bridge. The game invents the route, weather, cockpit photograph, coastal scene, bridge damage and dialogue. All voices are synthetic.

### Horizon, diary and orders

- Luz used Codex imagegen to develop the skyline from three local flight captures at `a2afb54`, through `flight.png` and `flight-dolomites.png`. The project archive holds the 2172 × 724 source at `.artifacts/concepts/piave26/panorama-original.png`. ImageMagick cropped rows 64 through 575, resized the strip to 2048 × 512 and rolled it 74 pixels right for `web/public/assets/wave25-sky/piave-dolomites.png`. The foothills and Dolomites are imaginary.
- Luz used Codex imagegen for the diary sheet with the Suzzara paintings `flashback_02_roots_inah.webp` and `flashback_03_realengo.webp` and the Piave flight study. ImageMagick split the sheet along the paper gutters. The three 1086-pixel-wide WebP exports in `web/public/briefing/piave/` are `01-print.webp`, `02-inah.webp` and `03-return.webp`. They retain rows 0 through 489, 490 through 953 and 954 through 1447 respectively.
- Luz drew `web/public/briefing/piave/route.svg` from the game coordinates and Dora's route study, following the Suffolk chart. The 720 × 228 diagram simplifies the fields and railway for the briefing.

### Speech

The game uses four dry MP3s from `web/public/audio/piave/` and adds the propeller sound separately.

- On 29 December, Luz combined two Sound takes in the fictional Ramos voice for `ramos-retrato.mp3`. Caio wrote the line "Eu olhava pro retrato e quase ouvia a voz dela." The 4.900 second mono recording runs at 24 kHz. It replaces `ramos-inah.mp3`, Nina's excerpt from `suzzara/flashback_02.mp3`. Suzzara keeps the full recording.
- `ramos-return.mp3` uses Luz's original Sound take in the fictional Ramos voice with a 50 ms fade-in. "Subi fazendo a curva. Lá embaixo, vi as explosões." The 5.800 second stereo master runs at 48 kHz and 117136 bps.
- `controle-rumo.mp3` uses samples 0 through 39495 at 24 kHz from `radio/navigate.mp3`. The source matches Luz's Kokoro `im_nicola` master byte for byte. Controle says "Mantenha o rumo, Jambock." The runway, final and go-around calls reuse the December Controle recordings in `radio/segunda/` with the same voice.
- `ala3-caca.mp3` uses samples 24380 through 53182 at 24 kHz from `radio/discover_fighter.mp3`, exported at 32 kHz. Ala 3 says "Caça inimigo em voo!" Wave 12 used Piper `pt_BR-cadu-medium` and radio effects listed as CC0 1.0 on Freesound, [154654](https://freesound.org/s/154654/), [447405](https://freesound.org/s/447405/) and [760245](https://freesound.org/s/760245/).

The live engine uses the existing propeller loop by TheRandomSoundByte2637, [Freesound 607776](https://freesound.org/s/607776/), recorded in the project as CC0 1.0. Reference rights, aircraft markings, image and voice generation terms, model licenses and release rights remain unverified.

## Historical opening and Suzzara formation, 1 January 2027

Luz cut Google Flow footage into the 36.500 s v5c master for `web/public/briefing/historical-intro.mp4` (1280 × 720 H.264, stereo AAC). The v5c flyover replaces frames 22–147 with a take from the approved still `00b-flyover.png` using Omni 1.2 Flash Frames. The final brushstroke dissolves into the game's existing emblem. The v4 mix uses Kokoro ONNX v1.0, Brazilian Portuguese voice `pm_santa` at 1.08 speed, the first 36.5 seconds of `music/menu-choro.mp3`, `engine/prop_loop.mp3` and locally synthesized effects. Luz discarded Flow audio.

The silent v5 cut supplies `web/public/briefing/suzzara/formation.mp4` (2.420 s). The matching WebP comes from `stills-v5/A-formation.png`. Both show pilots in the cockpits. Suzzara keeps the existing diary, Ramos recordings and captions. This review did not verify historical markings or release rights.

## Ramos in the Suzzara blast, 1 January 2027

Luz assembled the approved v6 film from Google Flow footage and the corrected cockpit paintings. The clean master ships unchanged as `web/public/briefing/suzzara/ramos-v6/film.mp4` (54.830 s, 1280 × 720 H.264, stereo AAC). The mix uses the existing Ramos performances, including `ramos-inah.mp3`, the briefing and Brazil tracks, and aircraft effects. The game plays the radio call and metal strike before the film.

The 16 JPEG stills come from the master. The ten transparent PNGs use Luz's review title artwork, including the route and Long Island inset. The player adds Dora's 18 timed lines separately. The March epilogue keeps its original art. Release rights and historical markings remain unverified.
