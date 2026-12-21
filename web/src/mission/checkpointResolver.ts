import type { ChapterId } from './catalog.ts';
import { MISSION_ID_PIAVE } from './catalog.ts';
import { chapterForCheckpointId, getChapterCheckpointById } from './chapterCheckpoints.ts';
import { CheckpointRegistry, type CheckpointDef } from './checkpoints.ts';

/** Unified lookup: Piave registry first (legacy ids), then Sprint 2 chapter checkpoints. */
export function resolveCheckpointDef(id: string): CheckpointDef | null {
  return CheckpointRegistry.getById(id) ?? getChapterCheckpointById(id);
}

export function checkpointBelongsToChapter(id: string, chapter: ChapterId): boolean {
  const chapterScoped = chapterForCheckpointId(id);
  if (chapterScoped !== null) return chapterScoped === chapter;
  return chapter === MISSION_ID_PIAVE && CheckpointRegistry.has(id);
}
