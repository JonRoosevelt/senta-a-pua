// Sprint 2 audio staged from concepts/sprint2/ship (sha256-pinned in ship/MANIFEST.json).
// Kept separate from the Wave 9/12 manifests so their release checks stay exact.

export const SPRINT2_RADIO_MANIFEST = {
  pro_contact: '/audio/radio/pro_contact.mp3',
  pro_flak: '/audio/radio/pro_flak.mp3',
  pro_wing_flak: '/audio/radio/pro_wing_flak.mp3',
  pro_trucks: '/audio/radio/pro_trucks.mp3',
  pro_hangar_attack: '/audio/radio/pro_hangar_attack.mp3',
  pro_hit_blind: '/audio/radio/pro_hit_blind.mp3',
  suf_takeoff: '/audio/radio/suf_takeoff.mp3',
  suf_rings: '/audio/radio/suf_rings.mp3',
  suf_wingman: '/audio/radio/suf_wingman.mp3',
  suf_gunnery: '/audio/radio/suf_gunnery.mp3',
  suf_bombing: '/audio/radio/suf_bombing.mp3',
  suf_clearance: '/audio/radio/suf_clearance.mp3',
} as const;

export type Sprint2RadioId = keyof typeof SPRINT2_RADIO_MANIFEST;

export const SPRINT2_RADIO_DURATIONS: Readonly<Record<Sprint2RadioId, number>> = {
  pro_contact: 5.418,
  pro_flak: 3.903,
  pro_wing_flak: 4.182,
  pro_trucks: 5.696,
  pro_hangar_attack: 4.693,
  pro_hit_blind: 7.445,
  suf_takeoff: 8.272,
  suf_rings: 7.749,
  suf_wingman: 4.351,
  suf_gunnery: 8.016,
  suf_bombing: 8.179,
  suf_clearance: 6.844,
};

export const SPRINT2_RADIO_PRIORITY: ReadonlyArray<Sprint2RadioId> = ['pro_hit_blind'];

export const SPRINT2_SFX_MANIFEST = {
  explosionMunitionsHangar: '/audio/sfx/explosion_munitions_hangar.mp3',
  oilCanopyHit: '/audio/sfx/oil_canopy_hit.mp3',
  navRingPass: '/audio/sfx/nav_ring_pass.mp3',
  rangeBullseyeHit: '/audio/sfx/range_bullseye_hit.mp3',
} as const;

export type Sprint2SfxKey = keyof typeof SPRINT2_SFX_MANIFEST;
