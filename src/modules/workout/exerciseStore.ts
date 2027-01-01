/**
 * src/modules/workout/exerciseStore.ts
 *
 * Single source of truth for exercise data and overrides across all screens (Task H2.1).
 * Owns reactive override state, custom media in IndexedDB, and effective exercise selectors/hooks.
 */

import { useSyncExternalStore, useMemo } from 'react'
import type { Exercise, ProgramExercise } from '../shared/types.ts'
import { getExerciseFromIndex as getRawCatalogExercise } from './exerciseIndex.ts'
import { getExerciseById } from './exercises.ts'
import {
  type EffectiveExercise,
  type ExerciseOverride,
  type OverrideMedia,
  type OverrideMediaKind,
  getAllExerciseOverrides,
  getExerciseOverride,
  selectEffectiveExercise,
  subscribeOverrides,
  notifyOverridesChanged,
  saveExerciseOverride,
  deleteExerciseOverride,
  resetAllOverrides,
  validateExerciseOverride,
  resizeUserImage,
  validateGifMagicBytes,
  validateExternalUrl,
  testExternalImageLoad,
  extractFirstFrame,
  MAX_USER_MEDIA_ITEMS,
  MAX_USER_MEDIA_TOTAL_BYTES,
} from './exerciseOverrides.ts'

export type {
  EffectiveExercise,
  ExerciseOverride,
  OverrideMedia,
  OverrideMediaKind,
}

export {
  getAllExerciseOverrides,
  getExerciseOverride,
  selectEffectiveExercise,
  subscribeOverrides,
  notifyOverridesChanged,
  saveExerciseOverride,
  deleteExerciseOverride,
  resetAllOverrides,
  validateExerciseOverride,
  resizeUserImage,
  validateGifMagicBytes,
  validateExternalUrl,
  testExternalImageLoad,
  extractFirstFrame,
  MAX_USER_MEDIA_ITEMS,
  MAX_USER_MEDIA_TOTAL_BYTES,
}

let snapshotVersion = 0
subscribeOverrides(() => {
  snapshotVersion++
})

function getVersionSnapshot(): number {
  return snapshotVersion
}

/**
 * Resolves a base Exercise from custom exercises, catalog, legacy list,
 * an optional program item, or an existing user override stub.
 */
export function resolveExerciseBase(
  exerciseId: string,
  programItem?: Partial<ProgramExercise> | null,
  customExercises: Exercise[] = [],
): Exercise | null {
  if (!exerciseId) return null
  const custom = customExercises.find((c) => c.id === exerciseId)
  if (custom) return custom

  const catalog = getRawCatalogExercise(exerciseId)
  if (catalog) return catalog

  const legacy = getExerciseById(exerciseId)
  if (legacy) return legacy

  if (programItem) {
    return {
      id: exerciseId,
      name: programItem.nameEn || '',
      nameEn: programItem.nameEn || '',
      nameAr: programItem.customName || '',
      measurementType: programItem.measurementType,
      perSide: programItem.perSide,
      restSeconds: programItem.restSeconds,
      targetMusclesAr: programItem.targetMusclesAr,
      targetSubMuscleAr: programItem.targetSubMuscleAr,
      howToStepsAr: programItem.stepsAr,
      steps_ar: programItem.stepsAr,
      benefitAr: programItem.benefitAr || programItem.understandingAr,
      imageUrl: programItem.imageUrl,
      gifUrl: programItem.gifUrl,
      archived: false,
      ...(programItem.videoUrl ? { videoUrl: programItem.videoUrl } : {}),
    } as Exercise
  }

  const ov = getExerciseOverride(exerciseId)
  if (ov) {
    return {
      id: exerciseId,
      name: ov.nameEn || '',
      nameEn: ov.nameEn || '',
      nameAr: ov.nameAr || '',
      descriptionAr: '',
      category: 'core',
      difficulty: 'beginner',
      equipment: 'bodyweight',
      archived: false,
    }
  }

  return null
}

/**
 * Pure function to get effective exercise by ID.
 * Merges raw catalog, legacy, custom exercise, or program item with active user overrides.
 */
export function getEffectiveExercise(
  exerciseId: string,
  customExercises: Exercise[] = [],
  programItem?: Partial<ProgramExercise> | null,
): EffectiveExercise | null {
  if (!exerciseId) return null
  const base = resolveExerciseBase(exerciseId, programItem, customExercises)
  if (!base) return null
  return selectEffectiveExercise(base)
}

/**
 * React hook returning the reactive effective exercise for an ID.
 * Automatically updates when overrides, custom images, or IndexedDB changes.
 */
export function useEffectiveExercise(
  exerciseId?: string,
  customExercises: Exercise[] = [],
  programItem?: Partial<ProgramExercise> | null,
): EffectiveExercise | null {
  useSyncExternalStore(
    subscribeOverrides,
    getVersionSnapshot,
    getVersionSnapshot,
  )

  return useMemo(() => {
    if (!exerciseId) return null
    return getEffectiveExercise(exerciseId, customExercises, programItem)
  }, [exerciseId, customExercises, programItem, snapshotVersion]) // eslint-disable-line react-hooks/exhaustive-deps
}

/**
 * React hook returning reactive effective exercises for a list of IDs.
 */
export function useEffectiveExercises(
  exerciseIds: string[],
  customExercises: Exercise[] = [],
): (EffectiveExercise | null)[] {
  useSyncExternalStore(
    subscribeOverrides,
    getVersionSnapshot,
    getVersionSnapshot,
  )

  return useMemo(() => {
    return exerciseIds.map((id) => getEffectiveExercise(id, customExercises))
  }, [exerciseIds, customExercises, snapshotVersion]) // eslint-disable-line react-hooks/exhaustive-deps
}
