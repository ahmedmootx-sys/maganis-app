import { useState, useMemo, useEffect } from 'react'
import type {
  Exercise,
  WorkoutProgram,
  ProgramDay,
  TrackingSession,
} from '../shared/types.ts'
import type { UserProfile } from '../onboarding/types.ts'
import { getCatalogReplacements, EXERCISES } from './exercises.ts'
import { getExerciseFromIndex as getRawCatalogExercise } from './exerciseIndex.ts'
import {
  getEffectiveExercise,
  useEffectiveExercise,
  resolveExerciseBase,
} from './exerciseStore.ts'
import { plural } from '../../utils/plural.ts'
import { ExerciseMarks } from '../../components/ExerciseMarks.tsx'
import { AnatomyMuscleMap } from './AnatomyMuscleMap.tsx'
import { ExerciseMediaCard } from '../../components/ExerciseMediaCard.tsx'
import {
  getExerciseDetailsWithLimitations,
  getRegionLabel,
  type LimitationRegion,
} from './limitations.ts'
import prescriptionRulesData from '../../data/prescription-rules.json'
import exerciseContentData from '../../data/exercise-content.json'
import exerciseFlagsData from '../../data/exercise-flags.json'
import {
  TopBar,
  Card,
  Callout,
  Button,
  Segmented,
  ConfirmSheet,
  Sheet,
  Icon,
} from '../../ui/index.ts'
import { fmtRange, fmtSets, fmtReps } from '../../utils/bidi.ts'
import {
  selectEffectiveExercise,
  getExerciseOverride,
  saveExerciseOverride,
  deleteExerciseOverride,
  type ExerciseOverride,
} from './exerciseOverrides.ts'
import {
  getEquipmentLabel,
  getDifficultyLabel,
  getMuscleGroupLabel,
  formatMuscleLabel,
} from '../../utils/labels.ts'
import { ExerciseEditSheet } from './ExerciseEditSheet.tsx'
import { CopyExerciseNameButton } from './CopyExerciseNameButton.tsx'
import { VideoPlayer } from './VideoPlayer.tsx'
import { Toast } from '../../components/Toast.tsx'
import { Claim, type ClaimStatus } from '../../content/Claim.tsx'
import { openExternalUrl } from '../../utils/urlHelper.ts'

interface AuthoredExerciseContent {
  whyThisExerciseAr?: string
  howItWorksAr?: string
  anatomicalFocusAr?: string
  scientificReferences?: string[]
  reviewedBy?: string
  reviewedAt?: string
}

interface ExerciseFlagInfo {
  flagType?: string
  badgeAr?: string
  riskReasonAr?: string
  saferAlternatives?: string[]
}

export interface ExerciseDetailViewProps {
  exerciseId: string
  exercise?: Exercise | Partial<Exercise>
  onBack?: () => void
  profile?: UserProfile | null
  program?: WorkoutProgram | null
  programDay?: ProgramDay | null
  sessions?: TrackingSession[]
  customExercises?: Exercise[]
  onSwapExercise?: (oldExerciseId: string, newExerciseId: string) => void
  onNavigateSettings?: () => void
  isModal?: boolean
}

/**
 * Cleans legacy exercise strings at render time:
 * - A name_ar ending with "(English name)" is split into Arabic title + English secondary
 * - Removes any "•" bullet separators
 */
export function cleanExerciseNames(
  exercise: Partial<Exercise> | Record<string, unknown>,
) {
  const ex = exercise as Record<string, unknown>
  let nameAr = String(ex.nameAr || ex.name_ar || '')
  let nameEn = String(ex.name || ex.name_en || '')

  // Split nameAr ending with "(English Name)"
  const matchParen = nameAr.match(/^(.*?)\s*\(([^)]+)\)\s*$/)
  if (matchParen) {
    const mainAr = matchParen[1].trim()
    const inParen = matchParen[2].trim()
    if (/[a-zA-Z]/.test(inParen)) {
      nameAr = mainAr
      if (!nameEn || nameEn === nameAr) {
        nameEn = inParen
      }
    }
  }

  // Remove bullet separators
  nameAr = nameAr.replace(/\s*[•·]\s*/g, ' ').trim()
  nameEn = nameEn.replace(/\s*[•·]\s*/g, ' ').trim()

  return { nameAr, nameEn }
}

/**
 * Checks if a string is empty or contains boilerplate template text
 */
function isBoilerplateOrEmpty(text?: string): boolean {
  if (!text || typeof text !== 'string') return true
  const trimmed = text.trim()
  if (trimmed.length === 0) return true
  // Generic template boilerplate phrases
  if (
    trimmed.includes('تمرين دفع أفقي مركب يركز على تفعيل واستطالة الألياف') ||
    trimmed.includes('تمرين سحب مركب لتطوير سماكة وعرض الظهر') ||
    trimmed.includes('تمرين مركب للجزء السفلي يستهدف بناء عضلات') ||
    trimmed.includes('تمرين دفع رأسي وعزل للأكتاف')
  ) {
    return true
  }
  return false
}

type TabType =
  'understanding' | 'muscles' | 'performance' | 'for_you' | 'history'

export function ExerciseDetailView({
  exerciseId,
  exercise: passedExercise,
  onBack,
  profile,
  program,
  programDay,
  sessions = [],
  onSwapExercise,
  onNavigateSettings,
  isModal = false,
}: ExerciseDetailViewProps) {
  const [activeTab, setActiveTab] = useState<TabType>(() => {
    if (typeof window !== 'undefined') {
      const match = window.location.hash.match(/[?&]tab=([^&]+)/)
      if (match && match[1]) {
        return match[1] as TabType
      }
    }
    return 'understanding'
  })
  const [swapModalConfirm, setSwapModalConfirm] = useState<{
    isOpen: boolean
    newExerciseId: string
    newExerciseName: string
  }>({ isOpen: false, newExerciseId: '', newExerciseName: '' })
  const [showSwapModal, setShowSwapModal] = useState(false)

  // Find exercise in unified library or use passed object
  const hookedEffective = useEffectiveExercise(exerciseId)
  const rawCatalog = getRawCatalogExercise(exerciseId)
  const legacyOrCatalogBase = useMemo(
    () => resolveExerciseBase(exerciseId),
    [exerciseId],
  )
  const isRealCatalog = Boolean(
    rawCatalog ||
    (passedExercise &&
      (passedExercise.steps_ar ||
        (passedExercise as { stepsAr?: string[] }).stepsAr ||
        passedExercise.targetMusclesAr ||
        (passedExercise.category &&
          passedExercise.equipment &&
          !passedExercise.id?.startsWith('custom-') &&
          passedExercise.descriptionAr !== 'تمرين مضاف عبر الذكاء الاصطناعي'))),
  )
  const exercise = isRealCatalog
    ? hookedEffective ||
      (rawCatalog
        ? selectEffectiveExercise(rawCatalog)
        : selectEffectiveExercise(passedExercise as Exercise))
    : null

  const [refreshKey, setRefreshKey] = useState(0)
  const [showEditSheet, setShowEditSheet] = useState(false)
  // Which field the edit sheet should scroll to and focus when it opens
  const [editFocus, setEditFocus] = useState<
    'video' | 'media' | 'image' | null
  >(null)
  const [toastMsg, setToastMsg] = useState('')
  const [showConfirmReset, setShowConfirmReset] = useState(false)
  const [undoOverrideSnapshot, setUndoOverrideSnapshot] = useState<{
    override: ExerciseOverride
    timer: number
  } | null>(null)

  const handleResetToCatalog = async () => {
    if (!exercise) return
    const existing = getExerciseOverride(exercise.id)
    if (!existing) return
    await deleteExerciseOverride(exercise.id)
    setShowConfirmReset(false)
    setRefreshKey((k) => k + 1)
    setToastMsg('رجّعنا التمرين زي ما كان')

    if (undoOverrideSnapshot?.timer) {
      window.clearTimeout(undoOverrideSnapshot.timer)
    }
    const timer = window.setTimeout(() => {
      setUndoOverrideSnapshot(null)
    }, 8000)
    setUndoOverrideSnapshot({ override: existing, timer })
  }

  const handleUndoReset = async () => {
    if (!undoOverrideSnapshot) return
    window.clearTimeout(undoOverrideSnapshot.timer)
    await saveExerciseOverride(undoOverrideSnapshot.override)
    setUndoOverrideSnapshot(null)
    setRefreshKey((k) => k + 1)
    setToastMsg('تمت استعادة تعديلاتك')
  }

  const limitationDetails = useMemo(() => {
    return getExerciseDetailsWithLimitations(exercise?.id || exerciseId)
  }, [exercise?.id, exerciseId])

  // Clean strings at render time
  const { nameAr, nameEn } = useMemo(() => {
    if (!exercise) return { nameAr: '', nameEn: '' }
    return cleanExerciseNames(exercise)
  }, [exercise])

  // Lookup authored scientific content from exercise-content.json
  const authoredContent = useMemo(() => {
    const exId = exercise?.id
    if (!exId) return null
    return (
      (exerciseContentData as Record<string, AuthoredExerciseContent>)[exId] ||
      null
    )
  }, [exercise])

  // Lookup risk and safety flags from exercise-flags.json
  const flagInfo = useMemo(() => {
    const exId = exercise?.id
    if (!exId) return null
    return (
      (exerciseFlagsData.exercises as Record<string, ExerciseFlagInfo>)[exId] ||
      null
    )
  }, [exercise])

  // Retrieve logged session history for this exercise
  const exerciseHistory = useMemo(() => {
    if (!exerciseId || !sessions || sessions.length === 0) return []
    const results: Array<{
      date: string
      sets: Array<{ reps: number; weightKg: number }>
      best1RM: number
      bestSet: { reps: number; weightKg: number } | null
    }> = []

    for (const s of sessions) {
      const match = s.exercises?.find((e) => e.exerciseId === exerciseId)
      if (match && match.sets && match.sets.length > 0) {
        let max1RM = 0
        let topSet: { reps: number; weightKg: number } | null = null

        for (const set of match.sets) {
          if (set.reps > 0 && set.weightKg > 0) {
            // Epley 1RM formula: weight * (1 + reps / 30)
            const epley = set.weightKg * (1 + set.reps / 30)
            if (epley > max1RM) {
              max1RM = epley
              topSet = set
            }
          }
        }

        results.push({
          date: s.date,
          sets: match.sets,
          best1RM: Math.round(max1RM * 10) / 10,
          bestSet: topSet,
        })
      }
    }

    return results
  }, [exerciseId, sessions])

  const hasHistory = exerciseHistory.length > 0

  // Calculate all-time PR (Personal Record)
  const allTimePR = useMemo(() => {
    let max = 0
    let bestSet: { reps: number; weightKg: number; date: string } | null = null
    for (const h of exerciseHistory) {
      if (h.best1RM > max && h.bestSet) {
        max = h.best1RM
        bestSet = { ...h.bestSet, date: h.date }
      }
    }
    return { max1RM: max, bestSet }
  }, [exerciseHistory])

  // Build Tab options (Sticky Tabs: 5 tabs)
  const tabOptions = useMemo(() => {
    return [
      { value: 'understanding', label: 'الفهم' },
      { value: 'muscles', label: 'العضلات' },
      { value: 'performance', label: 'الأداء' },
      { value: 'for_you', label: 'مع حالتي' },
      { value: 'history', label: 'السجل' },
    ] as Array<{ value: TabType; label: string }>
  }, [])

  useEffect(() => {
    if (
      !tabOptions.some((t) => t.value === activeTab) &&
      tabOptions.length > 0
    ) {
      setActiveTab(tabOptions[0].value)
    }
  }, [tabOptions, activeTab])

  // Prescription Rules & Personalisation computations
  interface PrescriptionRules {
    reviewed: boolean
    disclaimer: string
    rir_by_experience: Record<
      string,
      {
        standard_rir: number
        last_set_rir: number
        initial_weeks?: number
        initial_rir?: number
        basis: string
      }
    >
    rpe_to_rir_map: Record<string, { rir: number; textAr: string }>
    rest_seconds: Record<
      'compound' | 'isolation' | 'core_bodyweight',
      { min: number; max: number; basis: string }
    >
    tempo: {
      default: string
      eccentric_seconds: string
      concentric_seconds: string
      pause_seconds: string
      basis: string
    }
    progression: {
      model: string
      descriptionAr: string
      upper_body: { min_kg: number; max_kg: number; basis: string }
      lower_body: { min_kg: number; max_kg: number; basis: string }
      time_based_holds: {
        min_seconds: number
        max_seconds: number
        basis: string
      }
    }
    weekly_sets_bands: Record<
      string,
      { min: number; max: number; basis: string }
    >
    health_flag_rule: {
      calloutTextAr: string
      basis: string
    }
  }

  const rules = prescriptionRulesData as unknown as PrescriptionRules
  const userExperience = (profile?.experienceLevel || 'beginner') as
    'beginner' | 'intermediate' | 'advanced'
  const expRules =
    rules.rir_by_experience[userExperience] || rules.rir_by_experience.beginner

  // Program prescription for this exercise
  const programPrescription = useMemo(() => {
    if (!program || !exerciseId) return null
    for (const day of program.days) {
      const found = day.exercises.find((e) => e.exerciseId === exerciseId)
      if (found) {
        return {
          dayLabel: day.labelAr,
          dayIndex: day.dayIndex,
          sets: found.sets,
          reps: found.reps,
          restSeconds: found.restSeconds,
        }
      }
    }
    return null
  }, [program, exerciseId])

  // Weekly sets calculation for this exercise's muscle group
  const weeklySetsAnalysis = useMemo(() => {
    if (!program || !exercise) return null
    const group = exercise.category
    let totalSets = 0

    for (const day of program.days) {
      for (const exItem of day.exercises) {
        const fullEx = getEffectiveExercise(exItem.exerciseId)
        if (fullEx && fullEx.category === group) {
          totalSets += exItem.sets || 3
        }
      }
    }

    const band =
      rules.weekly_sets_bands[userExperience] ||
      rules.weekly_sets_bands.beginner
    let status: 'below' | 'inside' | 'above' = 'inside'
    let statusTextAr = 'ضمن المدى المثالي'

    if (totalSets < band.min) {
      status = 'below'
      statusTextAr = 'أقل من المدى المستهدف'
    } else if (totalSets > band.max) {
      status = 'above'
      statusTextAr = 'أعلى من المدى المستهدف'
    }

    return {
      totalSets,
      bandMin: band.min,
      bandMax: band.max,
      status,
      statusTextAr,
      basis: band.basis,
    }
  }, [program, exercise, userExperience, rules])

  // Rest seconds recommendations and mismatch flagging
  const restAnalysis = useMemo(() => {
    if (!exercise) {
      return {
        isCompound: false,
        min: 60,
        max: 120,
        basis: '',
        actualRest: undefined as number | undefined,
        mismatch: false,
      }
    }
    const isCompound =
      exercise.equipment === 'barbell' ||
      exercise.id?.includes('squat') ||
      exercise.id?.includes('bench') ||
      exercise.id?.includes('deadlift') ||
      exercise.id?.includes('press') ||
      exercise.id?.includes('row') ||
      exercise.id?.includes('pull_up')
    const isCoreOrBody =
      exercise.category === 'core' || exercise.equipment === 'bodyweight'

    const rec = isCoreOrBody
      ? rules.rest_seconds.core_bodyweight
      : isCompound
        ? rules.rest_seconds.compound
        : rules.rest_seconds.isolation

    const actualRest =
      exercise.restSeconds ||
      exercise.rest_seconds ||
      programPrescription?.restSeconds

    let mismatch = false
    if (actualRest && (actualRest < rec.min || actualRest > rec.max)) {
      mismatch = true
    }

    return {
      isCompound,
      min: rec.min,
      max: rec.max,
      basis: rec.basis,
      actualRest,
      mismatch,
    }
  }, [exercise, programPrescription, rules])

  // Place & equipment alternatives: if user trains at home or equipment missing
  const alternatives = useMemo(() => {
    if (!exercise) return []
    const userPlace = profile?.trainingLocation || 'gym'
    const isHome = userPlace === 'home'
    const isUnavailable =
      isHome &&
      (exercise.equipment === 'barbell' || exercise.equipment === 'machine')

    if (!isUnavailable) return []

    // Find 3 alternatives with same muscle group and available home equipment
    const matches = EXERCISES.filter(
      (e) =>
        e.id !== exercise.id &&
        e.category === exercise.category &&
        (e.equipment === 'dumbbell' ||
          e.equipment === 'bodyweight' ||
          e.equipment === 'band'),
    ).slice(0, 3)

    return matches
  }, [profile, exercise])

  // Double progression load advice
  const progressionAdvice = useMemo(() => {
    if (!exercise) {
      return {
        isLower: false,
        minKg: 1.25,
        maxKg: 2.5,
        basis: '',
      }
    }
    const isLower = exercise.category === 'legs'
    const step = isLower
      ? rules.progression.lower_body
      : rules.progression.upper_body
    return {
      isLower,
      minKg: step.min_kg,
      maxKg: step.max_kg,
      basis: step.basis,
    }
  }, [exercise, rules])

  // Search for the exercise in active program days or passed programDay
  const programExerciseInfo = useMemo(() => {
    if (programDay) {
      const allItems = [
        ...(programDay.exercises || []),
        ...(programDay.warmup || []),
        ...(programDay.cooldown || []),
        ...(programDay.pullPrep || []),
        ...(programDay.controlBlock || []),
      ]
      const found = allItems.find(
        (i) =>
          i.exerciseId === exerciseId ||
          (i.customName &&
            (i.customName === exerciseId ||
              exerciseId.includes(i.customName))) ||
          (i.nameEn &&
            (i.nameEn === exerciseId || exerciseId.includes(i.nameEn))),
      )
      if (found) {
        return {
          item: found,
          dayName: programDay.labelAr || programDay.name || 'اليوم التدريبي',
        }
      }
    }

    if (program?.days) {
      for (const day of program.days) {
        const allItems = [
          ...(day.exercises || []),
          ...(day.warmup || []),
          ...(day.cooldown || []),
          ...(day.pullPrep || []),
          ...(day.controlBlock || []),
        ]
        const found = allItems.find(
          (i) =>
            i.exerciseId === exerciseId ||
            (i.customName &&
              (i.customName === exerciseId ||
                exerciseId.includes(i.customName))) ||
            (i.nameEn &&
              (i.nameEn === exerciseId || exerciseId.includes(i.nameEn))),
        )
        if (found) {
          return {
            item: found,
            dayName: day.labelAr || day.name || 'اليوم التدريبي',
          }
        }
      }
    }
    return null
  }, [program, programDay, exerciseId])

  const aiExercise = useMemo(() => {
    const item = programExerciseInfo?.item
    const legacy = legacyOrCatalogBase
    const rawPassed = passedExercise as
      | (Partial<Exercise> & {
          customName?: string
          notes?: string
          repsMin?: number
          repsMax?: number
          sets?: number
          reps?: number
          restSeconds?: number
          targetSubMuscleAr?: string
          unit?: string
        })
      | undefined

    // Build a base Exercise from legacy -> program item -> passed exercise
    // and apply any active user override via selectEffectiveExercise.
    const baseNameAr =
      item?.customName ||
      rawPassed?.nameAr ||
      rawPassed?.customName ||
      legacy?.nameAr ||
      ''
    const baseNameEn =
      item?.nameEn ||
      rawPassed?.nameEn ||
      rawPassed?.name ||
      legacy?.nameEn ||
      legacy?.name ||
      ''

    const cleanedBase = cleanExerciseNames({
      nameAr: baseNameAr,
      nameEn: baseNameEn,
      name: baseNameEn,
    })

    const baseForOverride: Exercise = {
      ...(legacy || {}),
      id: exerciseId,
      name: cleanedBase.nameEn,
      nameEn: cleanedBase.nameEn,
      nameAr: cleanedBase.nameAr,
      measurementType:
        item?.measurementType ||
        rawPassed?.measurementType ||
        legacy?.measurementType,
      perSide: item?.perSide ?? rawPassed?.perSide ?? legacy?.perSide,
      environment: rawPassed?.environment ?? legacy?.environment,
      equipment: rawPassed?.equipment ?? legacy?.equipment,
      benefitAr:
        item?.benefitAr ||
        item?.understandingAr ||
        rawPassed?.benefitAr ||
        legacy?.benefitAr,
      mechanicsAr: rawPassed?.mechanicsAr || legacy?.mechanicsAr,
      howToStepsAr:
        item?.stepsAr ||
        rawPassed?.howToStepsAr ||
        rawPassed?.steps_ar ||
        legacy?.howToStepsAr ||
        legacy?.steps_ar,
      muscles: rawPassed?.muscles || legacy?.muscles,
      imageUrl: item?.imageUrl || rawPassed?.imageUrl || legacy?.imageUrl,
      gifUrl: item?.gifUrl || rawPassed?.gifUrl || legacy?.gifUrl,
      videoUrl:
        item?.videoUrl ||
        (rawPassed as { videoUrl?: string } | undefined)?.videoUrl ||
        (legacy as { videoUrl?: string } | undefined)?.videoUrl,
    } as Exercise

    const effective = selectEffectiveExercise(baseForOverride)
    const cleanedEffective = cleanExerciseNames(effective)

    let nameAr = cleanedEffective.nameAr
    const nameEn = cleanedEffective.nameEn

    if (!nameAr && !nameEn) {
      nameAr = 'تمرين بدون اسم'
    } else if (!nameAr) {
      nameAr = nameEn
    }

    const sets = item?.sets ?? rawPassed?.sets
    const reps = item?.reps ?? rawPassed?.reps
    const repsMin = item?.repsMin ?? rawPassed?.repsMin
    const repsMax = item?.repsMax ?? rawPassed?.repsMax
    const restSeconds = item?.restSeconds ?? rawPassed?.restSeconds
    let targetMuscle: string | undefined = undefined
    if (typeof item?.targetSubMuscleAr === 'string') {
      targetMuscle = item.targetSubMuscleAr
    } else if (typeof rawPassed?.target_ar === 'string') {
      targetMuscle = rawPassed.target_ar
    } else if (
      Array.isArray(legacy?.targetMusclesAr) &&
      legacy.targetMusclesAr[0]
    ) {
      targetMuscle = legacy.targetMusclesAr[0]
    } else if (typeof legacy?.target_ar === 'string') {
      targetMuscle = legacy.target_ar
    } else if (
      typeof (rawPassed as Record<string, unknown> | undefined)?.target ===
      'string'
    ) {
      targetMuscle = (rawPassed as Record<string, unknown>).target as string
    } else if (effective.muscles?.[0]?.id) {
      targetMuscle = effective.muscles[0].id
    }

    const notes =
      item?.notes ??
      rawPassed?.notes ??
      rawPassed?.descriptionAr ??
      ((rawPassed as Record<string, unknown> | undefined)?.description as
        string | undefined)

    return {
      effective,
      nameAr,
      nameEn,
      sets,
      reps,
      repsMin,
      repsMax,
      restSeconds,
      targetMuscle,
      notes,
      personalNote: effective.personalNote,
      videoUrl: effective.videoUrl,
      benefitAr: effective.benefitAr,
      mechanicsAr: effective.mechanicsAr,
      howToStepsAr: effective.howToStepsAr,
      muscles: effective.muscles,
      dayName: programExerciseInfo?.dayName,
      unit: item?.unit || (rawPassed as { unit?: string } | undefined)?.unit,
    }
    // hookedEffective subscribes us to override and IndexedDB media updates
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    programExerciseInfo,
    passedExercise,
    exerciseId,
    legacyOrCatalogBase,
    hookedEffective,
    refreshKey,
  ])

  if (!exercise) {
    const cleanAr = aiExercise.nameAr.trim()
    const cleanEn = aiExercise.nameEn.trim()
    const effectiveSearchName =
      cleanEn ||
      (cleanAr &&
      cleanAr !== 'تمرين بدون اسم' &&
      cleanAr !== 'تمرين مضاف عبر الذكاء الاصطناعي'
        ? cleanAr
        : '')
    const searchTarget = effectiveSearchName || 'تمرين رياضي'
    const googleQuery = encodeURIComponent(
      searchTarget + ' exercise form technique',
    )
    const youtubeQuery = encodeURIComponent(
      searchTarget + ' exercise form tutorial',
    )
    const pinterestQuery = encodeURIComponent(
      searchTarget + ' workout exercise',
    )

    const formatRepsText = () => {
      if (aiExercise.repsMin && aiExercise.repsMax) {
        const unitLabel = plural(aiExercise.repsMax, 'تكرار').replace(
          /^\d+\s*/,
          '',
        )
        return `${aiExercise.repsMin} - ${aiExercise.repsMax} ${unitLabel}`
      }
      if (typeof aiExercise.reps === 'number') {
        return plural(aiExercise.reps, 'تكرار')
      }
      return ''
    }

    return (
      <div
        className="exercise-detail-page screen-container"
        key={refreshKey}
        dir="rtl"
      >
        <div
          className="screen-content exercise-detail-container"
          style={{
            padding: '16px',
            display: 'flex',
            flexDirection: 'column',
            gap: '16px',
            maxWidth: '640px',
            margin: '0 auto',
            width: '100%',
            boxSizing: 'border-box',
            paddingBottom:
              'calc(var(--nav-height, 64px) + var(--safe-area-bottom, 16px) + 32px)',
          }}
        >
          {/* Header / Top bar */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '8px',
            }}
          >
            {onBack && (
              <Button
                variant="ghost"
                size="sm"
                onClick={onBack}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  minHeight: '38px',
                  height: 'auto',
                  padding: '6px 12px',
                }}
              >
                <Icon name="arrow-right" size={16} />
                <span>رجوع</span>
              </Button>
            )}
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '4px 10px',
                borderRadius: '999px',
                backgroundColor: 'var(--color-surface-2)',
                border: '1px solid var(--color-divider)',
                fontSize: '12px',
                fontWeight: 600,
                color: 'var(--color-primary, #2563eb)',
              }}
            >
              <Icon name="sparkles" size={14} />
              <span>تمرين مضاف عبر الذكاء الاصطناعي / مخصص</span>
            </div>
          </div>

          {/* Title Card */}
          <Card padding="md">
            <div
              style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}
            >
              <div>
                <h1
                  style={{
                    margin: '0 0 4px 0',
                    fontSize: '1.25rem',
                    fontWeight: 700,
                    color: 'var(--color-text)',
                    lineHeight: 1.4,
                  }}
                >
                  {cleanAr || cleanEn || 'تمرين بدون اسم'}
                </h1>
                {cleanEn && cleanEn !== cleanAr && (
                  <div
                    style={{
                      fontSize: '0.85rem',
                      color: 'var(--color-text-2)',
                      direction: 'ltr',
                      textAlign: 'right',
                    }}
                  >
                    <bdi dir="ltr">{cleanEn}</bdi>
                  </div>
                )}
              </div>

              {/* Actions: Copy and Edit */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  flexWrap: 'wrap',
                }}
              >
                <CopyExerciseNameButton
                  nameAr={cleanAr}
                  nameEn={cleanEn}
                  onToast={(msg) => setToastMsg(msg)}
                />
                <button
                  type="button"
                  data-testid="edit-exercise-btn"
                  onClick={() => {
                    setEditFocus(null)
                    setShowEditSheet(true)
                  }}
                  style={{
                    minHeight: 'var(--touch-target-min)',
                    padding: 'var(--space-2) var(--space-3)',
                    borderRadius: 'var(--radius-control)',
                    border: '1px solid var(--color-divider)',
                    backgroundColor: 'var(--color-surface)',
                    color: 'var(--color-text)',
                    fontSize: 'var(--font-size-sm)',
                    fontWeight: 'var(--font-weight-semibold)',
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                  }}
                >
                  <Icon name="pencil" size={15} />
                  <span>تعديل التمرين</span>
                </button>
              </div>
            </div>
          </Card>

          {/* Media Card (uploaded / external image or placeholder) */}
          <ExerciseMediaCard
            exercise={aiExercise.effective}
            showPlaceholderIfEmpty
            onToast={(msg) => setToastMsg(msg)}
            onAddImage={() => {
              setEditFocus('image')
              setShowEditSheet(true)
            }}
            onAddVideo={() => {
              setEditFocus('video')
              setShowEditSheet(true)
            }}
          />

          {/* Quick Search Section */}
          <Card padding="md">
            <div
              style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}
            >
              <div
                style={{ display: 'flex', alignItems: 'center', gap: '8px' }}
              >
                <Icon name="search" size={18} />
                <div
                  style={{
                    fontSize: '0.95rem',
                    fontWeight: 700,
                    color: 'var(--color-text)',
                  }}
                >
                  البحث عن التمرين ومعرفة طريقة الأداء
                </div>
              </div>
              <div
                style={{
                  fontSize: '0.82rem',
                  color: 'var(--color-text-2)',
                  lineHeight: 1.5,
                }}
              >
                اضغط على أي منصة للبحث المباشر عن صور التمرين، فيديوهات الشرح،
                والعضلات المستهدفة:
              </div>

              <div
                style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}
              >
                <a
                  href={`https://www.google.com/search?q=${googleQuery}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => {
                    e.preventDefault()
                    void openExternalUrl(
                      `https://www.google.com/search?q=${googleQuery}`,
                    )
                  }}
                  className="btn btn--secondary"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '10px 14px',
                    borderRadius: 'var(--radius-control)',
                    textDecoration: 'none',
                    minHeight: '44px',
                    color: 'var(--color-text)',
                    backgroundColor: 'var(--color-surface)',
                    border: '1px solid var(--color-divider)',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                    }}
                  >
                    <Icon name="search" size={16} />
                    <span>بحث Google (شرح، صور، عضلات)</span>
                  </div>
                  <Icon name="external-link" size={14} />
                </a>

                <a
                  href={`https://www.youtube.com/results?search_query=${youtubeQuery}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => {
                    e.preventDefault()
                    void openExternalUrl(
                      `https://www.youtube.com/results?search_query=${youtubeQuery}`,
                    )
                  }}
                  className="btn btn--secondary"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '10px 14px',
                    borderRadius: 'var(--radius-control)',
                    textDecoration: 'none',
                    minHeight: '44px',
                    color: 'var(--color-text)',
                    backgroundColor: 'var(--color-surface)',
                    border: '1px solid var(--color-divider)',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                    }}
                  >
                    <Icon name="play" size={16} />
                    <span>فيديوهات YouTube (طريقة الأداء بالتفصيل)</span>
                  </div>
                  <Icon name="external-link" size={14} />
                </a>

                <a
                  href={`https://www.pinterest.com/search/pins/?q=${pinterestQuery}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => {
                    e.preventDefault()
                    void openExternalUrl(
                      `https://www.pinterest.com/search/pins/?q=${pinterestQuery}`,
                    )
                  }}
                  className="btn btn--secondary"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '10px 14px',
                    borderRadius: 'var(--radius-control)',
                    textDecoration: 'none',
                    minHeight: '44px',
                    color: 'var(--color-text)',
                    backgroundColor: 'var(--color-surface)',
                    border: '1px solid var(--color-divider)',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                    }}
                  >
                    <Icon name="external-link" size={16} />
                    <span>بحث Pinterest (تمارين ومقاطع سريعة)</span>
                  </div>
                  <Icon name="external-link" size={14} />
                </a>
              </div>
            </div>
          </Card>

          {/* Prescription Details (if available) */}
          {(aiExercise.sets || aiExercise.reps || aiExercise.targetMuscle) && (
            <Card padding="md">
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '10px',
                }}
              >
                <div
                  style={{
                    fontSize: '0.9rem',
                    fontWeight: 700,
                    color: 'var(--color-text)',
                  }}
                >
                  تفاصيل التمرين المقررة في جدولك
                </div>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(2, 1fr)',
                    gap: '8px',
                  }}
                >
                  {typeof aiExercise.sets === 'number' &&
                    aiExercise.sets > 0 && (
                      <div
                        style={{
                          padding: '8px 10px',
                          borderRadius: 'var(--radius-control)',
                          backgroundColor: 'var(--color-surface-2)',
                          fontSize: '0.82rem',
                        }}
                      >
                        <div
                          style={{
                            color: 'var(--color-text-2)',
                            marginBottom: '2px',
                          }}
                        >
                          المجموعات
                        </div>
                        <div style={{ fontWeight: 700 }}>
                          {plural(aiExercise.sets, 'set')}
                        </div>
                      </div>
                    )}
                  {(aiExercise.reps ||
                    (aiExercise.repsMin && aiExercise.repsMax)) && (
                    <div
                      style={{
                        padding: '8px 10px',
                        borderRadius: 'var(--radius-control)',
                        backgroundColor: 'var(--color-surface-2)',
                        fontSize: '0.82rem',
                      }}
                    >
                      <div
                        style={{
                          color: 'var(--color-text-2)',
                          marginBottom: '2px',
                        }}
                      >
                        التكرارات
                      </div>
                      <div style={{ fontWeight: 700 }}>{formatRepsText()}</div>
                    </div>
                  )}
                  {aiExercise.restSeconds && (
                    <div
                      style={{
                        padding: '8px 10px',
                        borderRadius: 'var(--radius-control)',
                        backgroundColor: 'var(--color-surface-2)',
                        fontSize: '0.82rem',
                      }}
                    >
                      <div
                        style={{
                          color: 'var(--color-text-2)',
                          marginBottom: '2px',
                        }}
                      >
                        فترة الراحة
                      </div>
                      <div style={{ fontWeight: 700 }}>
                        {aiExercise.restSeconds} ثانية
                      </div>
                    </div>
                  )}
                  {aiExercise.targetMuscle && (
                    <div
                      style={{
                        padding: '8px 10px',
                        borderRadius: 'var(--radius-control)',
                        backgroundColor: 'var(--color-surface-2)',
                        fontSize: '0.82rem',
                      }}
                    >
                      <div
                        style={{
                          color: 'var(--color-text-2)',
                          marginBottom: '2px',
                        }}
                      >
                        العضلة المستهدفة
                      </div>
                      <div style={{ fontWeight: 700 }}>
                        {aiExercise.targetMuscle}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </Card>
          )}

          {/* Edited Instructions / Benefit / Personal Note (when present) */}
          {(aiExercise.benefitAr ||
            aiExercise.mechanicsAr ||
            (aiExercise.howToStepsAr &&
              aiExercise.howToStepsAr.length > 0)) && (
            <Card padding="md">
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '10px',
                }}
              >
                {aiExercise.benefitAr && (
                  <div style={{ fontSize: '0.85rem', lineHeight: 1.6 }}>
                    <div
                      style={{
                        fontWeight: 700,
                        marginBottom: '4px',
                        color: 'var(--color-text)',
                      }}
                    >
                      الفائدة
                    </div>
                    <div style={{ color: 'var(--color-text-2)' }}>
                      {aiExercise.benefitAr}
                    </div>
                  </div>
                )}
                {aiExercise.mechanicsAr && (
                  <div style={{ fontSize: '0.85rem', lineHeight: 1.6 }}>
                    <div
                      style={{
                        fontWeight: 700,
                        marginBottom: '4px',
                        color: 'var(--color-text)',
                      }}
                    >
                      آلية الحركة
                    </div>
                    <div style={{ color: 'var(--color-text-2)' }}>
                      {aiExercise.mechanicsAr}
                    </div>
                  </div>
                )}
                {aiExercise.howToStepsAr &&
                  aiExercise.howToStepsAr.length > 0 && (
                    <div style={{ fontSize: '0.85rem', lineHeight: 1.6 }}>
                      <div
                        style={{
                          fontWeight: 700,
                          marginBottom: '4px',
                          color: 'var(--color-text)',
                        }}
                      >
                        خطوات الأداء
                      </div>
                      <ol style={{ margin: 0, paddingRight: '18px' }}>
                        {aiExercise.howToStepsAr.map((step, i) => (
                          <li key={i} style={{ marginBottom: '4px' }}>
                            {step}
                          </li>
                        ))}
                      </ol>
                    </div>
                  )}
              </div>
            </Card>
          )}

          {/* Personal note (if saved in override) */}
          {aiExercise.personalNote && (
            <Card padding="md">
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '6px',
                }}
              >
                <div
                  style={{
                    fontSize: '0.9rem',
                    fontWeight: 700,
                    color: 'var(--color-text)',
                  }}
                >
                  ملاحظتك الشخصية
                </div>
                <div
                  style={{
                    fontSize: '0.85rem',
                    lineHeight: 1.6,
                    color: 'var(--color-text)',
                  }}
                >
                  {aiExercise.personalNote}
                </div>
              </div>
            </Card>
          )}

          {/* Coach notes (if available) */}
          {aiExercise.notes && (
            <Card padding="md">
              <div
                style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}
              >
                <div
                  style={{
                    fontSize: '0.9rem',
                    fontWeight: 700,
                    color: 'var(--color-text)',
                  }}
                >
                  توجيهات المدرب الذكي وملاحظات الأداء:
                </div>
                <div
                  style={{
                    fontSize: '0.85rem',
                    lineHeight: 1.6,
                    color: 'var(--color-text)',
                    backgroundColor: 'var(--color-surface-2)',
                    padding: '10px 12px',
                    borderRadius: 'var(--radius-control)',
                  }}
                >
                  {aiExercise.notes}
                </div>
              </div>
            </Card>
          )}

          {/* Informative Note */}
          <div
            style={{
              fontSize: '0.8rem',
              color: 'var(--color-text-2)',
              lineHeight: 1.5,
              padding: '10px 12px',
              borderRadius: 'var(--radius-control)',
              backgroundColor: 'var(--color-surface)',
              border: '1px solid var(--color-divider)',
            }}
          >
            هذا التمرين مضاف عبر الذكاء الاصطناعي أو مخصص لجدولك وغير مسجل في
            مكتبة التمارين الافتراضية. يمكنك دائماً البحث عن تفاصيله بالروابط
            المباشرة أعلاه أو استبداله بأي تمرين آخر من الجدول.
          </div>
        </div>

        {toastMsg && (
          <Toast message={toastMsg} onDismiss={() => setToastMsg('')} />
        )}

        {showEditSheet && (
          <ExerciseEditSheet
            isOpen={showEditSheet}
            onClose={() => {
              setShowEditSheet(false)
              setEditFocus(null)
            }}
            focusField={editFocus}
            exercise={aiExercise.effective}
            onSaved={() => setRefreshKey((k) => k + 1)}
            onResetOriginal={() => setRefreshKey((k) => k + 1)}
          />
        )}
      </div>
    )
  }

  return (
    <div
      className="exercise-detail-page screen-container"
      key={refreshKey}
      dir="rtl"
    >
      {/* 1. Header: Back button with title and reset action (D9, D3) */}
      <TopBar
        title={
          <span
            className="top-bar__title"
            style={{
              fontSize: '15px',
              fontWeight: 700,
              maxWidth: '220px',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {nameAr}
          </span>
        }
        onBack={onBack ? onBack : () => window.history.back()}
        backAriaLabel="رجوع"
        actions={
          exercise.isModified ? (
            <button
              type="button"
              data-testid="detail-reset-btn"
              onClick={() => setShowConfirmReset(true)}
              style={{
                border: '1px solid var(--color-danger-border, #fca5a5)',
                background: 'var(--color-danger-bg, rgba(239, 68, 68, 0.1))',
                color: 'var(--color-danger, #ef4444)',
                borderRadius: '8px',
                padding: '4px 10px',
                fontSize: '12px',
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              إعادة الضبط
            </button>
          ) : undefined
        }
      />

      <div
        className="screen-content exercise-detail-container"
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: '14px',
          maxWidth: '640px',
          margin: '0 auto',
          width: '100%',
          boxSizing: 'border-box',
          paddingBottom:
            'calc(var(--nav-height, 64px) + var(--safe-area-bottom, 16px) + 32px)',
        }}
      >
        {/* Title and English subtitle block (wraps naturally, line-height >= 1.5, text-wrap: balance) */}
        <div
          className="exercise-detail-title-block"
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: '8px',
            width: '100%',
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '8px',
              flexWrap: 'wrap',
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                flexWrap: 'wrap',
              }}
            >
              <h1
                style={{
                  margin: 0,
                  fontSize: '22px',
                  fontWeight: 800,
                  lineHeight: 1.5,
                  textWrap: 'balance',
                  color: 'var(--color-text)',
                }}
              >
                {nameAr}
              </h1>
              <ExerciseMarks
                hasVideo={exercise.hasVideo}
                hasCustomMedia={exercise.hasCustomMedia}
              />
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <CopyExerciseNameButton
                nameAr={nameAr}
                nameEn={nameEn}
                onToast={(msg) => setToastMsg(msg)}
              />
              <button
                type="button"
                data-testid="edit-exercise-btn"
                onClick={() => {
                  setEditFocus(null)
                  setShowEditSheet(true)
                }}
                style={{
                  minHeight: 'var(--touch-target-min)',
                  padding: 'var(--space-2) var(--space-3)',
                  borderRadius: 'var(--radius-control)',
                  border: '1px solid var(--color-divider)',
                  backgroundColor: 'var(--color-surface)',
                  color: 'var(--color-text)',
                  fontSize: 'var(--font-size-sm)',
                  fontWeight: 'var(--font-weight-semibold)',
                  cursor: 'pointer',
                }}
              >
                تعديل التمرين
              </button>
            </div>
          </div>

          {nameEn && (
            <div style={{ fontSize: '13px', color: 'var(--color-text-2)' }}>
              <bdi dir="ltr">{nameEn}</bdi>
            </div>
          )}
        </div>

        {/* Real Meta Chips (including category tag moved from TopBar into chips row) */}
        <div
          className="exercise-detail-chips-row"
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: '8px',
            width: '100%',
          }}
        >
          <span
            className="chip chip--accent"
            style={{
              fontWeight: 700,
              background: 'var(--color-accent-subtle, rgba(255, 107, 0, 0.12))',
              color: 'var(--color-accent-text, #ff6b00)',
              border: '1px solid var(--color-accent, #ff6b00)',
            }}
          >
            {getMuscleGroupLabel(exercise.category)}
          </span>
          <span className="chip">{getEquipmentLabel(exercise.equipment)}</span>
          <span className="chip">
            {getDifficultyLabel(exercise.difficulty)}
          </span>
          {exercise.targetSubMuscleAr && (
            <span className="chip">
              {formatMuscleLabel(exercise.targetSubMuscleAr)}
            </span>
          )}
          {'isCustom' in exercise &&
            Boolean((exercise as { isCustom?: boolean }).isCustom) && (
              <span
                className="chip chip--custom"
                style={{
                  fontWeight: 700,
                  background: 'var(--color-surface-2)',
                  color: 'var(--color-text)',
                  border: '1px solid var(--color-divider)',
                }}
              >
                أضفته أنت
              </span>
            )}
          {exercise.archived && (
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                background: 'rgba(245, 158, 11, 0.12)',
                border: '1px solid var(--color-warning, #f59e0b)',
                borderRadius: 'var(--radius-control)',
                padding: '4px 10px',
              }}
            >
              <span
                style={{ fontSize: '12px', fontWeight: 700, color: '#f59e0b' }}
              >
                خارج القائمة المختصرة
              </span>
              {onSwapExercise && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setShowSwapModal(true)}
                  style={{
                    minHeight: '32px',
                    height: 'auto',
                    padding: '4px 10px',
                    fontSize: '12px',
                  }}
                >
                  استبدل
                </Button>
              )}
            </div>
          )}
        </div>

        {/* Risk Banner / Callout if flagged */}
        {flagInfo && (
          <Callout
            variant={flagInfo.flagType === 'high_risk' ? 'danger' : 'warning'}
            title={
              flagInfo.badgeAr ||
              (flagInfo.flagType === 'high_risk'
                ? 'عالي الخطورة'
                : 'تنبيه أمان')
            }
          >
            <div
              style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}
            >
              <p style={{ margin: 0, fontSize: '13.5px', lineHeight: 1.5 }}>
                {flagInfo.riskReasonAr}
              </p>
              {flagInfo.saferAlternatives &&
                flagInfo.saferAlternatives.length > 0 && (
                  <div style={{ marginTop: '4px' }}>
                    <div
                      style={{
                        fontSize: '12px',
                        fontWeight: 700,
                        marginBottom: '6px',
                      }}
                    >
                      بدائل أكثر أماناً موصى بها:
                    </div>
                    <div
                      style={{
                        display: 'flex',
                        flexWrap: 'wrap',
                        gap: '6px',
                      }}
                    >
                      {flagInfo.saferAlternatives.map((altId: string) => {
                        const altEx = getEffectiveExercise(altId)
                        const altName = altEx
                          ? altEx.nameAr || altEx.name
                          : altId
                        return (
                          <div
                            key={altId}
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '6px',
                              background: 'var(--color-surface)',
                              padding: '4px 8px',
                              borderRadius: 'var(--radius-control)',
                              border: '1px solid var(--color-divider)',
                              fontSize: '12px',
                            }}
                          >
                            <span>{altName}</span>
                            {onSwapExercise && (
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={() =>
                                  exercise.id &&
                                  onSwapExercise(exercise.id, altId)
                                }
                                style={{
                                  padding: '2px 6px',
                                  fontSize: '11px',
                                  height: '24px',
                                }}
                              >
                                استبدال
                              </Button>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )}
            </div>
          </Callout>
        )}

        {/* Visual Media Card & No Image Placeholder (Task G5-B4) */}
        <ExerciseMediaCard
          exercise={exercise}
          showPlaceholderIfEmpty
          onToast={(msg) => setToastMsg(msg)}
          onAddImage={() => {
            setEditFocus('media')
            setShowEditSheet(true)
          }}
          onAddVideo={() => {
            setEditFocus('video')
            setShowEditSheet(true)
          }}
        />

        {/* Video Player Section (Task G5-B3) */}
        <VideoPlayer
          videoUrl={exercise.videoUrl}
          exerciseName={nameAr}
          onAddVideo={() => {
            setEditFocus('video')
            setShowEditSheet(true)
          }}
        />

        {/* Personal Note Card if present */}
        {exercise.personalNote && (
          <div
            data-testid="exercise-personal-note-card"
            style={{
              padding: 'var(--space-3)',
              borderRadius: 'var(--radius-card)',
              backgroundColor: 'var(--color-surface)',
              border: '1px solid var(--color-divider)',
              display: 'flex',
              flexDirection: 'column',
              gap: 'var(--space-1)',
            }}
          >
            <span
              style={{
                fontSize: 'var(--font-size-xs)',
                fontWeight: 'bold',
                color: 'var(--color-accent-text)',
              }}
            >
              ملاحظتك الشخصية:
            </span>
            <p
              style={{
                margin: 0,
                fontSize: 'var(--font-size-sm)',
                color: 'var(--color-text)',
                whiteSpace: 'pre-wrap',
              }}
            >
              {exercise.personalNote}
            </p>
          </div>
        )}

        {/* Sticky Tabs Header (44px height, container inherits border radius, solid background) */}
        <div
          className="exercise-detail-tabs-header"
          style={{
            position: 'sticky',
            top: isModal
              ? '0px'
              : 'calc(var(--top-bar-height) + var(--safe-area-top))',
            zIndex: 20,
            background: 'var(--color-surface, var(--card-bg, #1e222b))',
            paddingBlock: '6px',
            width: '100%',
          }}
        >
          <div
            style={{
              overflowX: 'auto',
              scrollbarWidth: 'none',
              borderRadius: 'var(--radius-control)',
            }}
          >
            <Segmented
              options={tabOptions}
              value={activeTab}
              onChange={(val) => setActiveTab(val as TabType)}
              className="exercise-tabs-segmented"
            />
          </div>
        </div>

        {/* TAB 1: الفهم */}
        {activeTab === 'understanding' && (
          <div
            style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}
          >
            {authoredContent ? (
              <>
                {/* ليه التمرين ده؟ */}
                <Card padding="md">
                  <h3
                    style={{
                      fontSize: '15px',
                      fontWeight: 700,
                      margin: '0 0 8px 0',
                      color: 'var(--color-text)',
                    }}
                  >
                    ليه التمرين ده؟
                  </h3>
                  <p
                    style={{
                      margin: 0,
                      fontSize: '14px',
                      lineHeight: 1.6,
                      color: 'var(--color-text)',
                    }}
                  >
                    {authoredContent.whyThisExerciseAr}
                  </p>
                </Card>

                {/* إزاي بيشتغل */}
                <Card padding="md">
                  <h3
                    style={{
                      fontSize: '15px',
                      fontWeight: 700,
                      margin: '0 0 8px 0',
                      color: 'var(--color-text)',
                    }}
                  >
                    إزاي بيشتغل
                  </h3>
                  <p
                    style={{
                      margin: 0,
                      fontSize: '14px',
                      lineHeight: 1.6,
                      color: 'var(--color-text)',
                    }}
                  >
                    {authoredContent.howItWorksAr}
                  </p>
                </Card>

                {/* بيستهدف إيه */}
                <Card padding="md">
                  <h3
                    style={{
                      fontSize: '15px',
                      fontWeight: 700,
                      margin: '0 0 8px 0',
                      color: 'var(--color-text)',
                    }}
                  >
                    التركيز التشريحي
                  </h3>
                  <p
                    style={{
                      margin: 0,
                      fontSize: '14px',
                      lineHeight: 1.6,
                      color: 'var(--color-text)',
                    }}
                  >
                    {authoredContent.anatomicalFocusAr}
                  </p>
                </Card>

                {/* المراجع العلمية */}
                {authoredContent.scientificReferences &&
                  authoredContent.scientificReferences.length > 0 && (
                    <Card padding="md">
                      <h3
                        style={{
                          fontSize: '14px',
                          fontWeight: 700,
                          margin: '0 0 8px 0',
                          color: 'var(--color-text)',
                        }}
                      >
                        المراجع العلمية المعتمدة
                      </h3>
                      <ul
                        style={{
                          margin: 0,
                          paddingInlineStart: '18px',
                          fontSize: '12.5px',
                          lineHeight: 1.6,
                          color: 'var(--color-text-2)',
                        }}
                      >
                        {authoredContent.scientificReferences.map(
                          (ref: string, idx: number) => (
                            <li
                              key={idx}
                              dir="ltr"
                              style={{ textAlign: 'start' }}
                            >
                              {ref}
                            </li>
                          ),
                        )}
                      </ul>
                      {authoredContent.reviewedBy && (
                        <div
                          style={{
                            marginTop: '8px',
                            fontSize: '11px',
                            color: 'var(--color-text-2)',
                          }}
                        >
                          مراجعة: {authoredContent.reviewedBy} (
                          {authoredContent.reviewedAt})
                        </div>
                      )}
                    </Card>
                  )}
              </>
            ) : !isBoilerplateOrEmpty(exercise.benefitAr) ||
              !isBoilerplateOrEmpty(exercise.mechanicsAr) ||
              !isBoilerplateOrEmpty(exercise.benefit) ||
              !isBoilerplateOrEmpty(exercise.mechanics) ? (
              <>
                {/* ليه التمرين ده؟ */}
                {(!isBoilerplateOrEmpty(exercise.benefitAr) ||
                  !isBoilerplateOrEmpty(exercise.benefit)) && (
                  <Card padding="md">
                    <h3
                      style={{
                        fontSize: '15px',
                        fontWeight: 700,
                        margin: '0 0 8px 0',
                        color: 'var(--color-text)',
                      }}
                    >
                      ليه التمرين ده؟
                    </h3>
                    <Claim
                      id={`ex_benefit.${exercise.id || exercise.key}`}
                      status={
                        (exercise.content_status as ClaimStatus) ||
                        'coach_authored'
                      }
                      as="p"
                      style={{
                        margin: 0,
                        fontSize: '14px',
                        lineHeight: 1.6,
                        color: 'var(--color-text)',
                      }}
                    >
                      {exercise.benefitAr || exercise.benefit}
                    </Claim>
                  </Card>
                )}

                {/* إزاي بيشتغل */}
                {(!isBoilerplateOrEmpty(exercise.mechanicsAr) ||
                  !isBoilerplateOrEmpty(exercise.mechanics) ||
                  !isBoilerplateOrEmpty(exercise.descriptionAr)) && (
                  <Card padding="md">
                    <h3
                      style={{
                        fontSize: '15px',
                        fontWeight: 700,
                        margin: '0 0 8px 0',
                        color: 'var(--color-text)',
                      }}
                    >
                      إزاي بيشتغل
                    </h3>
                    <Claim
                      id={`ex_mechanics.${exercise.id || exercise.key}`}
                      status={
                        (exercise.content_status as ClaimStatus) ||
                        'coach_authored'
                      }
                      as="p"
                      style={{
                        margin: 0,
                        fontSize: '14px',
                        lineHeight: 1.6,
                        color: 'var(--color-text)',
                      }}
                    >
                      {exercise.mechanicsAr ||
                        exercise.mechanics ||
                        exercise.descriptionAr}
                    </Claim>
                  </Card>
                )}

                {/* بيستهدف إيه */}
                {(exercise.target ||
                  (exercise.targetMusclesAr &&
                    exercise.targetMusclesAr.length > 0)) && (
                  <Card padding="md">
                    <h3
                      style={{
                        fontSize: '15px',
                        fontWeight: 700,
                        margin: '0 0 8px 0',
                        color: 'var(--color-text)',
                      }}
                    >
                      بيستهدف إيه
                    </h3>
                    {exercise.target && (
                      <p
                        style={{
                          margin: '0 0 8px 0',
                          fontSize: '14px',
                          lineHeight: 1.6,
                          color: 'var(--color-text)',
                        }}
                      >
                        {exercise.target}
                      </p>
                    )}
                    {exercise.targetMusclesAr &&
                      exercise.targetMusclesAr.length > 0 && (
                        <div
                          style={{
                            display: 'flex',
                            flexWrap: 'wrap',
                            gap: '6px',
                          }}
                        >
                          {exercise.targetMusclesAr.map(
                            (m: string, i: number) => (
                              <span
                                key={i}
                                style={{
                                  fontSize: '12px',
                                  padding: '3px 9px',
                                  borderRadius: 'var(--radius-full)',
                                  background: 'var(--color-surface-2)',
                                  color: 'var(--color-text)',
                                }}
                              >
                                {formatMuscleLabel(m)}
                              </span>
                            ),
                          )}
                        </div>
                      )}
                  </Card>
                )}

                {/* المصدر العلمي */}
                {(exercise.medicalSource || exercise.reference) && (
                  <div
                    style={{
                      fontSize: '11.5px',
                      color: 'var(--color-text-2)',
                      paddingInline: '4px',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '6px',
                      flexWrap: 'wrap',
                    }}
                  >
                    <span>المصدر العلمي:</span>
                    <bdi dir="ltr">
                      {exercise.medicalSource || exercise.reference}
                    </bdi>
                    <span
                      style={{
                        fontSize: '10.5px',
                        padding: '1px 6px',
                        borderRadius: 'var(--radius-full)',
                        background: 'var(--color-surface-2)',
                        color: 'var(--color-text-2)',
                      }}
                    >
                      {(exercise.medicalSource || exercise.reference || '')
                        .toLowerCase()
                        .includes('gray') ||
                      (exercise.medicalSource || exercise.reference || '')
                        .toLowerCase()
                        .includes('kendall')
                        ? 'مرجع عام'
                        : 'دراسة محددة'}
                    </span>
                  </div>
                )}
              </>
            ) : (
              /* Honest placeholder card */
              <Card padding="lg">
                <div style={{ textAlign: 'center', padding: '20px 12px' }}>
                  <h3
                    style={{
                      fontSize: '15px',
                      fontWeight: 700,
                      margin: '0 0 8px 0',
                      color: 'var(--color-text)',
                    }}
                  >
                    تفاصيل الفهم التشريحي لهذا التمرين قيد المراجعة والتوثيق
                  </h3>
                  <p
                    style={{
                      margin: 0,
                      fontSize: '13.5px',
                      color: 'var(--color-text-2)',
                      lineHeight: 1.6,
                    }}
                  >
                    شغالين على توثيق التحليل الحركي للتمرين ده بدقة علمية. تقدر
                    تشوف خطوات الأداء الفنية وإرشادات الأمان في تبويب «الأداء».
                  </p>
                </div>
              </Card>
            )}
          </div>
        )}

        {/* TAB 2: العضلات */}
        {activeTab === 'muscles' && (
          <div
            style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}
          >
            <AnatomyMuscleMap
              exercise={exercise}
              mapNote={exercise.mapNote || exercise.map_note}
              isFullView={true}
            />
          </div>
        )}

        {/* TAB 3: الأداء */}
        {activeTab === 'performance' && (
          <div
            style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}
          >
            {/* Numbered Steps Cards */}
            {(() => {
              const stepsList = exercise.howToStepsAr || exercise.steps
              if (!stepsList || stepsList.length === 0) return null
              return (
                <div className="steps-cards-list">
                  {stepsList.map((step: string, i: number) => (
                    <div key={i} className="step-card">
                      <span className="step-card__number">{i + 1}</span>
                      <Claim
                        id={`ex_step.${exercise.id || exercise.key}.${i}`}
                        status={
                          (exercise.content_status as ClaimStatus) ||
                          'coach_authored'
                        }
                        as="p"
                        className="step-card__text"
                      >
                        {step}
                      </Claim>
                    </div>
                  ))}
                </div>
              )
            })()}

            {/* أخطاء شائعة (Only if data has them) */}
            {(() => {
              const mistakesList =
                exercise.commonMistakes || exercise.common_mistakes
              if (!mistakesList || mistakesList.length === 0) return null
              return (
                <Card padding="md">
                  <h3
                    style={{
                      fontSize: '15px',
                      fontWeight: 700,
                      margin: '0 0 8px 0',
                      color: 'var(--color-danger)',
                    }}
                  >
                    أخطاء شائعة
                  </h3>
                  <ul
                    style={{
                      margin: 0,
                      paddingInlineStart: '20px',
                      fontSize: '14px',
                      lineHeight: 1.6,
                    }}
                  >
                    {mistakesList.map((m: string, i: number) => (
                      <li key={i}>{m}</li>
                    ))}
                  </ul>
                </Card>
              )
            })()}

            {/* إشارات الأمان (Only if data has them) */}
            {(() => {
              const safetyList =
                exercise.safetyCues ||
                exercise.safety_cues ||
                exercise.avoidForInjuries
              if (!safetyList || safetyList.length === 0) return null
              return (
                <Card padding="md">
                  <h3
                    style={{
                      fontSize: '15px',
                      fontWeight: 700,
                      margin: '0 0 8px 0',
                      color: 'var(--color-warning)',
                    }}
                  >
                    إشارات الأمان والوقاية
                  </h3>
                  <ul
                    style={{
                      margin: 0,
                      paddingInlineStart: '20px',
                      fontSize: '14px',
                      lineHeight: 1.6,
                    }}
                  >
                    {safetyList.map((c: string, i: number) => (
                      <li key={i}>{c}</li>
                    ))}
                  </ul>
                </Card>
              )
            })()}

            {/* Tempo / Breathing Block (Only if data has them) */}
            {(exercise.tempo || exercise.breathing) && (
              <Card padding="md">
                <h3
                  style={{
                    fontSize: '15px',
                    fontWeight: 700,
                    margin: '0 0 8px 0',
                    color: 'var(--color-text)',
                  }}
                >
                  إيقاع الحركة والتنفس
                </h3>
                {exercise.tempo && (
                  <p style={{ margin: '0 0 4px 0', fontSize: '13.5px' }}>
                    <strong>الإيقاع</strong> {exercise.tempo}
                  </p>
                )}
                {exercise.breathing && (
                  <p style={{ margin: 0, fontSize: '13.5px' }}>
                    <strong>التنفس</strong> {exercise.breathing}
                  </p>
                )}
              </Card>
            )}
          </div>
        )}

        {/* TAB 4: مع حالتي (Personalisation & Health) */}
        {activeTab === 'for_you' && (
          <div
            style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}
          >
            {/* Section: مع حالتك — Limitations & Injuries Integration */}
            {limitationDetails && (
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '10px',
                  background: 'var(--color-surface-2)',
                  padding: '14px 16px',
                  borderRadius: 'var(--radius-card)',
                  border: '1px solid var(--color-border)',
                }}
              >
                <div
                  style={{
                    fontSize: '15px',
                    fontWeight: 800,
                    color: 'var(--color-text)',
                  }}
                >
                  مع حالتك الصحية
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                  {Object.entries(limitationDetails.loads || {}).map(
                    ([reg, load]) => (
                      <span
                        key={reg}
                        className={`badge ${load === 'high' ? 'tag-danger' : load === 'moderate' ? 'tag-warning' : 'tag-muted'}`}
                        style={{
                          padding: '4px 10px',
                          borderRadius: 'var(--radius-full)',
                          fontSize: '12px',
                          fontWeight: 700,
                        }}
                      >
                        {getRegionLabel(reg as LimitationRegion)} —{' '}
                        {load === 'high'
                          ? 'حمل عالٍ'
                          : load === 'moderate'
                            ? 'حمل متوسط'
                            : 'حمل خفيف'}
                      </span>
                    ),
                  )}
                </div>

                {limitationDetails.note_ar && (
                  <p
                    style={{
                      fontSize: '13px',
                      color: 'var(--color-text)',
                      lineHeight: 1.5,
                      margin: 0,
                    }}
                  >
                    {limitationDetails.note_ar}
                  </p>
                )}

                {limitationDetails.alternatives &&
                  limitationDetails.alternatives.length > 0 && (
                    <div
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '6px',
                        marginTop: '4px',
                      }}
                    >
                      <span
                        style={{
                          fontSize: '12.5px',
                          fontWeight: 700,
                          color: 'var(--color-text-2)',
                        }}
                      >
                        بدائل أخف مقترحة
                      </span>
                      <div
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '6px',
                        }}
                      >
                        {limitationDetails.alternatives.map((altId) => {
                          const altEx = getEffectiveExercise(altId)
                          const altName = altEx?.nameAr || altId
                          return (
                            <div
                              key={altId}
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                padding: '8px 12px',
                                background: 'var(--color-surface)',
                                borderRadius: 'var(--radius-control)',
                                border: '1px solid var(--color-border)',
                              }}
                            >
                              <span
                                style={{
                                  fontSize: '13px',
                                  fontWeight: 600,
                                }}
                              >
                                {altName}
                              </span>
                              {onSwapExercise && exercise.id && (
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  onClick={() =>
                                    setSwapModalConfirm({
                                      isOpen: true,
                                      newExerciseId: altId,
                                      newExerciseName: altName,
                                    })
                                  }
                                >
                                  استبدال في اليوم
                                </Button>
                              )}
                            </div>
                          )
                        })}
                      </div>
                    </div>
                  )}
              </div>
            )}

            {/* Top Label & Disclaimer */}
            <div
              style={{
                fontSize: '12px',
                color: 'var(--color-text-2)',
                background: 'var(--color-surface-2)',
                padding: '8px 12px',
                borderRadius: 'var(--radius-control)',
                textAlign: 'center',
              }}
            >
              {rules.disclaimer}
            </div>

            {/* Health Callout if applicable */}
            {profile?.medical?.hasIssues && (
              <Callout
                variant="warning"
                title="تنبيه صحي"
                message={rules.health_flag_rule.calloutTextAr}
              />
            )}

            {/* Program Prescription & RIR Guidance */}
            <Card padding="md">
              <h3
                style={{
                  fontSize: '15px',
                  fontWeight: 700,
                  margin: '0 0 10px 0',
                  color: 'var(--color-text)',
                }}
              >
                الجهد والتكرارات الاحتياطية
              </h3>
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '8px',
                  fontSize: '13.5px',
                }}
              >
                <div>
                  <strong>
                    المستهدف لمستواك (
                    {userExperience === 'beginner'
                      ? 'مبتدئ'
                      : userExperience === 'intermediate'
                        ? 'متوسط'
                        : 'متقدم'}
                    ):
                  </strong>{' '}
                  RIR {expRules.standard_rir} (اترك {expRules.standard_rir}{' '}
                  تكرارات قبل الفشل العضلي)
                </div>
                <div
                  style={{
                    fontSize: '12px',
                    color: 'var(--color-text-2)',
                    lineHeight: 1.5,
                  }}
                >
                  {expRules.basis}
                </div>
                {programPrescription && (
                  <div
                    style={{
                      marginTop: '4px',
                      padding: '8px',
                      background: 'var(--color-surface-2)',
                      borderRadius: 'var(--radius-control)',
                    }}
                  >
                    <strong>وصفة جدولك ({programPrescription.dayLabel})</strong>{' '}
                    {fmtSets(programPrescription.sets)} ×{' '}
                    {programPrescription.reps === 0
                      ? 'أقصى عدد'
                      : fmtReps(programPrescription.reps)}
                  </div>
                )}
              </div>
            </Card>

            {/* Rest & Tempo */}
            <Card padding="md">
              <h3
                style={{
                  fontSize: '15px',
                  fontWeight: 700,
                  margin: '0 0 10px 0',
                  color: 'var(--color-text)',
                }}
              >
                فترة الراحة والإيقاع
              </h3>
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '8px',
                  fontSize: '13.5px',
                }}
              >
                <div>
                  <strong>الراحة المقترحة</strong>{' '}
                  {fmtRange(restAnalysis.min, restAnalysis.max, 'ثانية')}
                  {restAnalysis.actualRest && (
                    <span
                      style={{
                        marginInlineStart: '6px',
                        color: restAnalysis.mismatch
                          ? 'var(--color-warning)'
                          : 'inherit',
                      }}
                    >
                      (المسجل بالتمرين: {restAnalysis.actualRest} ثانية)
                    </span>
                  )}
                </div>
                {restAnalysis.mismatch && (
                  <div
                    style={{ fontSize: '12px', color: 'var(--color-warning)' }}
                  >
                    ملاحظة: الراحة المسجلة تختلف عن المدى العلمي الموصى به لنوع
                    التمرين.
                  </div>
                )}
                <div style={{ fontSize: '12px', color: 'var(--color-text-2)' }}>
                  {restAnalysis.basis.includes('(ATP-CP)') ? (
                    <>
                      {restAnalysis.basis.split('(ATP-CP)')[0]}
                      <bdi dir="ltr">(ATP-CP)</bdi>
                      {restAnalysis.basis.split('(ATP-CP)')[1]}
                    </>
                  ) : (
                    restAnalysis.basis
                  )}
                </div>
                <div style={{ marginTop: '4px' }}>
                  <strong>إيقاع الحركة</strong> {rules.tempo.default}
                </div>
                <div style={{ fontSize: '12px', color: 'var(--color-text-2)' }}>
                  {rules.tempo.basis}
                </div>
              </div>
            </Card>

            {/* Progression & First Load */}
            <Card padding="md">
              <h3
                style={{
                  fontSize: '15px',
                  fontWeight: 700,
                  margin: '0 0 10px 0',
                  color: 'var(--color-text)',
                }}
              >
                خطة التدرج والوزن المبدئي
              </h3>
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '8px',
                  fontSize: '13.5px',
                }}
              >
                <div>
                  <strong>الوزن المبدئي</strong> ابدأ بوزن تقدر تعمل بيه{' '}
                  {programPrescription?.reps || 10} تكرار مع RIR{' '}
                  {expRules.standard_rir}.
                </div>
                <div>
                  <strong>الزيادة التدريجية</strong> عند الوصول لأعلى مدى
                  التكرارات في كل المجموعات، زد الوزن بمقدار{' '}
                  {fmtRange(
                    progressionAdvice.minKg,
                    progressionAdvice.maxKg,
                    'كجم',
                  )}
                  .
                </div>
                <div style={{ fontSize: '12px', color: 'var(--color-text-2)' }}>
                  {progressionAdvice.basis}
                </div>
              </div>
            </Card>

            {/* Weekly Sets Analysis */}
            {weeklySetsAnalysis && (
              <Card padding="md">
                <h3
                  style={{
                    fontSize: '15px',
                    fontWeight: 700,
                    margin: '0 0 10px 0',
                    color: 'var(--color-text)',
                  }}
                >
                  الحجم التدريبي الأسبوعي لعضلة (
                  {getMuscleGroupLabel(exercise.category)})
                </h3>
                <div
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '8px',
                    fontSize: '13.5px',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                    }}
                  >
                    <span>مجموعاتك في الجدول الحالي</span>
                    <strong style={{ fontSize: '15px' }}>
                      {fmtSets(weeklySetsAnalysis.totalSets)}
                    </strong>
                  </div>
                  <div>
                    المدى الموصى به لمستواك{' '}
                    {fmtRange(
                      weeklySetsAnalysis.bandMin,
                      weeklySetsAnalysis.bandMax,
                      'مجموعة أسبوعياً',
                    )}
                  </div>
                  <div
                    style={{
                      fontSize: '12.5px',
                      fontWeight: 600,
                      color:
                        weeklySetsAnalysis.status === 'inside'
                          ? 'var(--color-success)'
                          : 'var(--color-warning)',
                    }}
                  >
                    حالتك: {weeklySetsAnalysis.statusTextAr}
                  </div>
                  <div
                    style={{ fontSize: '12px', color: 'var(--color-text-2)' }}
                  >
                    {weeklySetsAnalysis.basis}
                  </div>
                </div>
              </Card>
            )}

            {/* Alternatives if Home / Unavailable */}
            {alternatives.length > 0 && (
              <Card padding="md">
                <h3
                  style={{
                    fontSize: '15px',
                    fontWeight: 700,
                    margin: '0 0 8px 0',
                    color: 'var(--color-text)',
                  }}
                >
                  بدائل مناسبة لمكان تمرينك (المنزل)
                </h3>
                <p
                  style={{
                    fontSize: '12.5px',
                    color: 'var(--color-text-2)',
                    margin: '0 0 10px 0',
                  }}
                >
                  هذا التمرين يتطلب معدات جيم غير متوفرة في منزلك، إليك 3 بدائل
                  بنفس الاستهداف العضلي:
                </p>
                <div
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '8px',
                  }}
                >
                  {alternatives.map((alt) => (
                    <div
                      key={alt.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '8px 12px',
                        background: 'var(--color-surface-2)',
                        borderRadius: 'var(--radius-control)',
                      }}
                    >
                      <div style={{ display: 'flex', flexDirection: 'column' }}>
                        <span style={{ fontSize: '13.5px', fontWeight: 600 }}>
                          {alt.nameAr}
                        </span>
                        <span
                          style={{
                            fontSize: '11px',
                            color: 'var(--color-text-2)',
                          }}
                        >
                          {getEquipmentLabel(alt.equipment)}
                        </span>
                      </div>
                      {onSwapExercise && (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            onSwapExercise(exercise.id || exerciseId, alt.id)
                          }
                        >
                          تبديل في الجدول
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              </Card>
            )}

            {/* CTA for Missing Profile Fields */}
            {(!profile?.body?.weightKg || !profile?.experienceLevel) && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '12px 14px',
                  borderRadius: 'var(--radius-card)',
                  background: 'var(--color-surface)',
                  border: '1px solid var(--color-divider)',
                }}
              >
                <span style={{ fontSize: '13px', color: 'var(--color-text)' }}>
                  أكمل بيانات ملفك في الإعدادات لتخصيص أدق
                </span>
                {onNavigateSettings && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={onNavigateSettings}
                  >
                    الإعدادات
                  </Button>
                )}
              </div>
            )}
          </div>
        )}

        {/* TAB 5: السجل (History) */}
        {activeTab === 'history' && (
          <div
            style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}
          >
            {hasHistory ? (
              <>
                {/* PR Badge & Best Estimated 1RM */}
                {allTimePR.bestSet && (
                  <Card padding="md">
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                      }}
                    >
                      <div>
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '6px',
                          }}
                        >
                          <span
                            style={{
                              fontSize: '11px',
                              fontWeight: 700,
                              padding: '2px 8px',
                              borderRadius: 'var(--radius-full)',
                              background: 'var(--color-accent)',
                              color: '#14161A',
                            }}
                          >
                            رقم قياسي PR
                          </span>
                          <h3
                            style={{
                              margin: 0,
                              fontSize: '15px',
                              fontWeight: 700,
                            }}
                          >
                            أفضل أداء مسجل
                          </h3>
                        </div>
                        <div
                          style={{
                            fontSize: '12px',
                            color: 'var(--color-text-2)',
                            marginTop: '4px',
                          }}
                        >
                          بتاريخ {allTimePR.bestSet.date}:{' '}
                          {allTimePR.bestSet.weightKg} كجم ×{' '}
                          {allTimePR.bestSet.reps} تكرار
                        </div>
                      </div>
                      <div style={{ textAlign: 'end' }}>
                        <div
                          style={{
                            fontSize: '20px',
                            fontWeight: 700,
                            color: 'var(--color-accent-text)',
                          }}
                        >
                          {allTimePR.max1RM} كجم
                        </div>
                        <div
                          style={{
                            fontSize: '11px',
                            color: 'var(--color-text-2)',
                          }}
                        >
                          1RM التقديري (Epley)
                        </div>
                      </div>
                    </div>
                  </Card>
                )}

                {/* Weight Progression Over Time Line / Bars */}
                <Card padding="md">
                  <h3
                    style={{
                      fontSize: '14px',
                      fontWeight: 700,
                      margin: '0 0 12px 0',
                      color: 'var(--color-text)',
                    }}
                  >
                    تطور الأوزان عبر الجلسات
                  </h3>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'flex-end',
                      gap: '8px',
                      height: '100px',
                      paddingBottom: '4px',
                    }}
                  >
                    {exerciseHistory.map((h, idx) => {
                      const maxW = Math.max(
                        ...h.sets.map((s) => s.weightKg || 0),
                        10,
                      )
                      const heightPct = Math.min(
                        100,
                        Math.max(
                          20,
                          (maxW / (allTimePR.bestSet?.weightKg || 100)) * 100,
                        ),
                      )
                      return (
                        <div
                          key={idx}
                          style={{
                            flex: 1,
                            display: 'flex',
                            flexDirection: 'column',
                            alignItems: 'center',
                            gap: '4px',
                            height: '100%',
                            justifyContent: 'flex-end',
                          }}
                        >
                          <span
                            style={{
                              fontSize: '10px',
                              color: 'var(--color-text-2)',
                            }}
                          >
                            {maxW}
                          </span>
                          <div
                            style={{
                              width: '100%',
                              maxWidth: '24px',
                              height: `${heightPct}%`,
                              background:
                                maxW === allTimePR.bestSet?.weightKg
                                  ? 'var(--color-accent)'
                                  : 'var(--color-surface-2)',
                              borderRadius: '4px 4px 0 0',
                              transition: 'height var(--transition-fast)',
                            }}
                          />
                          <span
                            style={{
                              fontSize: '9px',
                              color: 'var(--color-text-2)',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {h.date.slice(5)}
                          </span>
                        </div>
                      )
                    })}
                  </div>
                </Card>

                {/* Past Sessions List */}
                <div
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '8px',
                  }}
                >
                  <h3
                    style={{
                      fontSize: '14px',
                      fontWeight: 700,
                      margin: '4px 0',
                      color: 'var(--color-text)',
                    }}
                  >
                    الجلسات السابقة
                  </h3>
                  {exerciseHistory.map((sessionItem, sIdx) => (
                    <div
                      key={sIdx}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '10px 14px',
                        borderRadius: 'var(--radius-control)',
                        background: 'var(--color-surface)',
                        border: '1px solid var(--color-divider)',
                      }}
                    >
                      <div>
                        <div style={{ fontSize: '13px', fontWeight: 600 }}>
                          {sessionItem.date}
                        </div>
                        <div
                          style={{
                            fontSize: '12px',
                            color: 'var(--color-text-2)',
                            marginTop: '2px',
                          }}
                        >
                          {sessionItem.sets
                            .map((s) => `${s.weightKg}k×${s.reps}`)
                            .join(' · ')}
                        </div>
                      </div>
                      {sessionItem.best1RM > 0 && (
                        <div style={{ textAlign: 'end', fontSize: '12px' }}>
                          <span style={{ color: 'var(--color-text-2)' }}>
                            1RM:{' '}
                          </span>
                          <strong>{sessionItem.best1RM} كجم</strong>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <Card padding="lg">
                <div style={{ textAlign: 'center', padding: '24px 16px' }}>
                  <h3
                    style={{
                      fontSize: '15px',
                      fontWeight: 700,
                      margin: '0 0 8px 0',
                      color: 'var(--color-text)',
                    }}
                  >
                    لا يوجد سجل سابق لهذا التمرين
                  </h3>
                  <p
                    style={{
                      margin: 0,
                      fontSize: '13.5px',
                      color: 'var(--color-text-2)',
                      lineHeight: 1.6,
                    }}
                  >
                    عند تسجيل جلسات تدريبية تحتوي على هذا التمرين، سيظهر هنا
                    تاريخ الأوزان والتكرارات وأفضل 1RM تقديري وتطور الأداء مع
                    الوقت.
                  </p>
                </div>
              </Card>
            )}
          </div>
        )}
      </div>

      <ConfirmSheet
        isOpen={swapModalConfirm.isOpen}
        onClose={() =>
          setSwapModalConfirm({
            isOpen: false,
            newExerciseId: '',
            newExerciseName: '',
          })
        }
        title="تأكيد استبدال التمرين"
        message={`هل تريد استبدال (${nameAr}) بالتمرين البديل (${swapModalConfirm.newExerciseName}) في جدول اليوم؟`}
        confirmLabel="استبدال"
        cancelLabel="إلغاء"
        onConfirm={() => {
          if (exercise?.id && onSwapExercise) {
            onSwapExercise(exercise.id, swapModalConfirm.newExerciseId)
          }
          setSwapModalConfirm({
            isOpen: false,
            newExerciseId: '',
            newExerciseName: '',
          })
        }}
      />

      {showSwapModal && exercise && (
        <Sheet
          isOpen={showSwapModal}
          onClose={() => setShowSwapModal(false)}
          title="استبدال التمرين المؤرشف"
        >
          <div
            style={{
              padding: '16px',
              display: 'flex',
              flexDirection: 'column',
              gap: '12px',
            }}
          >
            <p
              style={{
                margin: 0,
                fontSize: '13.5px',
                color: 'var(--color-text-2)',
              }}
            >
              هذا التمرين خارج القائمة المختصرة المعتمدة. اختر تمريناً معتمداً
              بديلاً بنفس الاستهداف العضلي:
            </p>
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '8px',
                maxHeight: '360px',
                overflowY: 'auto',
              }}
            >
              {getCatalogReplacements(exercise).map((rep) => (
                <button
                  key={rep.id}
                  type="button"
                  onClick={() => {
                    if (onSwapExercise && exercise.id) {
                      onSwapExercise(exercise.id, rep.id)
                      setShowSwapModal(false)
                    }
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '10px 14px',
                    background: 'var(--color-surface-2)',
                    border: '1px solid var(--color-divider)',
                    borderRadius: 'var(--radius-control)',
                    cursor: 'pointer',
                    textAlign: 'start',
                  }}
                >
                  <div>
                    <div
                      style={{
                        fontSize: '14px',
                        fontWeight: 700,
                        color: 'var(--color-text)',
                      }}
                    >
                      {rep.nameAr}
                    </div>
                    <div
                      style={{ fontSize: '12px', color: 'var(--color-text-2)' }}
                      dir="ltr"
                    >
                      {rep.nameEn || rep.name}
                    </div>
                  </div>
                  <span
                    className="btn btn--secondary btn--small"
                    style={{ pointerEvents: 'none' }}
                  >
                    اختيار
                  </span>
                </button>
              ))}
            </div>
          </div>
        </Sheet>
      )}

      {showEditSheet && (
        <ExerciseEditSheet
          isOpen={showEditSheet}
          onClose={() => {
            setShowEditSheet(false)
            setEditFocus(null)
          }}
          focusField={editFocus}
          exercise={exercise}
          onSaved={() => setRefreshKey((k) => k + 1)}
          onResetOriginal={() => setRefreshKey((k) => k + 1)}
        />
      )}

      {/* Reset to Catalog Confirmation Sheet (D3) */}
      <ConfirmSheet
        isOpen={showConfirmReset}
        onClose={() => setShowConfirmReset(false)}
        onConfirm={handleResetToCatalog}
        title="استعادة بيانات التمرين الأصلية؟"
        message="هل أنت متأكد من رغبتك في حذف جميع تعديلاتك والرجوع إلى بيانات الكتالوج الأصلية؟ سيتم فقدان: الاسم، الصورة، خطوات الأداء، العضلات المستهدفة، الملاحظة الشخصية، ورابط الفيديو."
        confirmLabel="نعم، رجّع الأصلي"
        cancelLabel="إلغاء"
      />

      {/* 8-second Undo Toast for Reset (D3) */}
      {undoOverrideSnapshot && (
        <div
          data-testid="undo-reset-toast"
          style={{
            position: 'fixed',
            bottom: 'calc(var(--nav-height, 64px) + 20px)',
            left: '16px',
            right: '16px',
            zIndex: 1000,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            background: 'var(--color-surface, #1e2024)',
            color: 'var(--color-text, #fff)',
            padding: '12px 16px',
            borderRadius: '12px',
            boxShadow: '0 4px 20px rgba(0,0,0,0.4)',
            border: '1px solid var(--color-divider)',
          }}
        >
          <span style={{ fontSize: '13.5px', fontWeight: 600 }}>
            رجّعنا التمرين زي ما كان
          </span>
          <Button variant="secondary" size="sm" onClick={handleUndoReset}>
            تراجع
          </Button>
        </div>
      )}

      {toastMsg && (
        <Toast message={toastMsg} onDismiss={() => setToastMsg('')} />
      )}
    </div>
  )
}
