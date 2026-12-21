import type { GameState } from '../core/state.ts';
import { MISSION_ID_PIAVE, isChapterId, type ChapterId } from './catalog.ts';

// Chapter identity lives beside core state (core/state.ts is owned by the world renderer wave)
// so existing Piave runtime/test contracts stay untouched; default chapter is Piave.
const CHAPTER_BY_STATE = new WeakMap<GameState, ChapterId>();

export function getChapter(state: GameState): ChapterId {
  return CHAPTER_BY_STATE.get(state) ?? MISSION_ID_PIAVE;
}

export function setChapter(state: GameState, chapter: ChapterId): void {
  CHAPTER_BY_STATE.set(state, chapter);
}

export function getChapterForMissionId(missionId: string): ChapterId {
  return isChapterId(missionId) ? missionId : MISSION_ID_PIAVE;
}
