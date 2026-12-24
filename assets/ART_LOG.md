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
