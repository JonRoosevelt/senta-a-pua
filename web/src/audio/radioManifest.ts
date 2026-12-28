export const RADIO_AUDIO_MANIFEST: Readonly<Record<string, string>> = {
  piave_rumo: '/audio/piave/controle-rumo.mp3',
  piave_caca: '/audio/piave/ala3-caca.mp3',
  takeoff: '/audio/radio/takeoff.mp3',
  form_up: '/audio/radio/form_up.mp3',
  navigate: '/audio/radio/navigate.mp3',
  target_run: '/audio/radio/target_run.mp3',
  piave_spotter_recon: '/audio/radio/piave_spotter_recon.mp3',
  suppress: '/audio/radio/suppress.mp3',
  attack: '/audio/radio/attack.mp3',
  first_hit: '/audio/radio/first_hit.mp3',
  german_response: '/audio/radio/german_response.mp3',
  egress: '/audio/radio/egress.mp3',
  return_to_base: '/audio/radio/return_to_base.mp3',
  flak_cleared: '/audio/radio/flak_cleared.mp3',
  fighter_down: '/audio/radio/fighter_down.mp3',
  trucks_fleeing: '/audio/radio/trucks_fleeing.mp3',
  recon_smoke: '/audio/radio/recon_smoke.mp3',
  recon_flak: '/audio/radio/recon_flak.mp3',
  wing_target: '/audio/radio/wing_target.mp3',
  wing_flak: '/audio/radio/wing_flak.mp3',
  discover_train: '/audio/radio/discover_train.mp3',
  discover_fighter: '/audio/radio/discover_fighter.mp3',
  out_of_bounds: '/audio/radio/out_of_bounds.mp3',
};

export const SFX_AUDIO_MANIFEST = {
  gunShot: '/audio/sfx/gun_50cal_shot.mp3',
  gunBurst: '/audio/sfx/gun_50cal_burst.mp3',
  explosionHeavy: '/audio/sfx/explosion_heavy.mp3',
  explosionMedium: '/audio/sfx/explosion_medium.mp3',
  flakBurst: '/audio/sfx/flak_burst.mp3',
  enemyCannon: '/audio/sfx/enemy_cannon.mp3',
  bf109Engine: '/audio/sfx/bf109_engine.mp3',
  bombWhistle: '/audio/sfx/bomb_whistle.mp3',
} as const;

export type SfxKey = keyof typeof SFX_AUDIO_MANIFEST;

export function resolveAudioUrl(path: string): string {
  const base =
    typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL
      ? import.meta.env.BASE_URL
      : '/';
  const normalized = base.endsWith('/') ? base : `${base}/`;
  return `${normalized}${path.replace(/^\/+/, '')}`;
}
