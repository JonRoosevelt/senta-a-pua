export const SPRINT2_RADIO_MANIFEST = {
  pro_flak: '/audio/radio/pro_flak.mp3',
  pro_wing_flak: '/audio/radio/pro_wing_flak.mp3',
  pro_hit_blind: '/audio/suzzara/pro_hit_blind.mp3',
  suf_takeoff: '/audio/radio/suf_takeoff.mp3',
  suf_rings: '/audio/radio/suf_rings.mp3',
  suf_wingman: '/audio/radio/suf_wingman.mp3',
  suf_gunnery: '/audio/radio/suf_gunnery.mp3',
  suf_bombing: '/audio/radio/suf_bombing.mp3',
  suf_clearance: '/audio/radio/suf_clearance.mp3',
  suf_final: '/audio/radio/suf_final.mp3',
  suf_go_around: '/audio/radio/suf_go_around.mp3',
} as const;

export type Sprint2RadioId = keyof typeof SPRINT2_RADIO_MANIFEST;

export const SPRINT2_RADIO_DURATIONS: Readonly<Record<Sprint2RadioId, number>> = {
  pro_flak: 3.903,
  pro_wing_flak: 4.182,
  pro_hit_blind: 1.203,
  suf_takeoff: 8.272,
  suf_rings: 7.749,
  suf_wingman: 4.351,
  suf_gunnery: 8.016,
  suf_bombing: 8.179,
  suf_clearance: 2.862,
  suf_final: 3.456,
  suf_go_around: 2.976,
};

export const SPRINT2_RADIO_PRIORITY: ReadonlyArray<Sprint2RadioId> = ['pro_hit_blind'];

export const SPRINT2_SFX_MANIFEST = {
  explosionMunitionsHangar: '/audio/sfx/explosion_munitions_hangar.mp3',
  oilCanopyHit: '/audio/sfx/oil_canopy_hit.mp3',
  navRingPass: '/audio/sfx/nav_ring_pass.mp3',
  rangeBullseyeHit: '/audio/sfx/range_bullseye_hit.mp3',
} as const;

export type Sprint2SfxKey = keyof typeof SPRINT2_SFX_MANIFEST;
