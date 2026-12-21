export interface CanopyOverlayStateArgs {
  overlayActive: boolean;
  flashbackActive: boolean;
  screen: string;
  paused?: boolean;
}

// The oil-canopy overlay sits above the briefing/flashback/pause screens (z-index 45 vs 40), so it
// must be cleared as soon as the blast hands off to the flashback cutscene, is paused, or any
// non-mission screen is shown.
export function shouldResetCanopyOverlay(args: CanopyOverlayStateArgs): boolean {
  return args.overlayActive && (args.flashbackActive || args.paused === true || args.screen !== 'mission');
}
