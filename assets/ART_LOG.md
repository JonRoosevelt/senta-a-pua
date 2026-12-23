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
