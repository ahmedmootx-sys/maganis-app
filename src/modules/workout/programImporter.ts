import {
  ProgramImportSchema,
  type ImportedProgram,
  type ImportedDay,
  type ImportedItem,
} from './importSchema.ts'
import type {
  WorkoutProgram,
  ProgramDay,
  ProgramExercise,
  WorkoutSplitType,
  Goal,
  ExerciseSection,
  CardioConfig,
  MeasurementType,
  ExerciseMuscleTarget,
} from '../shared/types.ts'
import {
  saveExerciseOverride,
  type ExerciseOverride,
} from './exerciseOverrides.ts'
import {
  ALL_EXERCISES,
  CATALOG_EXERCISES,
  EXERCISE_ALIASES,
} from './exercises.ts'
import {
  getExerciseTags,
  type UserLimitation,
  type RegionTag,
} from './limitations.ts'

export interface ProgramImporterOptions {
  limitations?: UserLimitation[] | null
}

export interface ImportItemDiagnostic {
  dayName: string
  exerciseName: string
  exerciseId: string | null
  status: 'matched' | 'custom' | 'unreviewed' | 'warning' | 'danger'
  message?: string
  tags: RegionTag[]
}

export interface ImportResult {
  success: boolean
  program?: WorkoutProgram
  rawProgram?: ImportedProgram
  diagnostics: ImportItemDiagnostic[]
  errors: string[]
  warnings: string[]
  stats: {
    daysCount: number
    totalItems: number
    matchedItems: number
    customItems: number
    limitationConflicts: number
  }
}

/**
 * Extracts JSON content from raw user text or markdown code fence.
 */
export function extractJsonFromText(rawText: string): string {
  const trimmed = rawText.trim()
  if (!trimmed) return ''

  // 1. Try markdown code block
  const codeBlockMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)
  if (codeBlockMatch) {
    return codeBlockMatch[1].trim()
  }

  // 2. Find outermost balanced curly braces
  const firstBrace = trimmed.indexOf('{')
  const lastBrace = trimmed.lastIndexOf('}')
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1).trim()
  }

  return trimmed
}

/**
 * Translates JSON parse errors into Arabic with line and column references.
 */
export function formatJsonSyntaxError(err: unknown, jsonText: string): string {
  const message = err instanceof Error ? err.message : String(err)
  let line = 1
  let column = 1

  const posMatch = message.match(/position\s+(\d+)/i)
  if (posMatch) {
    const pos = parseInt(posMatch[1], 10)
    const prefix = jsonText.slice(0, Math.min(pos, jsonText.length))
    const lines = prefix.split('\n')
    line = lines.length
    column = lines[lines.length - 1].length + 1
  } else {
    const lineColMatch = message.match(/line\s+(\d+)\s+column\s+(\d+)/i)
    if (lineColMatch) {
      line = parseInt(lineColMatch[1], 10)
      column = parseInt(lineColMatch[2], 10)
    }
  }

  let hint =
    'يرجى التأكد من صحة علامات التنصيص المزدوجة والفواصل وإغلاق كافة الأقواس المعقوفة.'
  if (message.includes('Unexpected end')) {
    hint =
      'نهاية غير متوقعة للملف، يبدو أن كائن JSON غير مكتمل أو ينقصه قوس إغلاق.'
  } else if (message.includes('Unexpected token')) {
    hint =
      'رمز غير متوقع، تأكد من استخدام علامات تنصيص مزدوجة وعدم وضع فاصلة زائدة في نهاية القوائم.'
  }

  return `خطأ في بناء جملة JSON عند السطر ${line} والعمود ${column}: ${hint}`
}

/**
 * Pre-processes and fixes known fixture and AI-generated quirks on an item:
 * 1. Omit "عضلة رئيسية" in targetSubMuscleAr
 * 2. Split compound customName "اسم عربي (Name En) [قيد المراجعة]" into customName, nameEn, needsReview
 * 3. Convert reps: 0 + amrap: true to reps: null
 * 4. Resolve exerciseId aliases and matching
 */
export function cleanItem(
  raw: Record<string, unknown>,
): Record<string, unknown> {
  const item = { ...raw }

  // 1. Omit targetSubMuscleAr: "عضلة رئيسية"
  if (
    item.targetSubMuscleAr === 'عضلة رئيسية' ||
    item.targetSubMuscleAr === 'عضلة رئيسية '
  ) {
    delete item.targetSubMuscleAr
  }

  // 2. Map name or exerciseName to customName if customName is absent
  if (!item.customName) {
    if (typeof item.name === 'string') {
      item.customName = item.name
    } else if (typeof item.exerciseName === 'string') {
      item.customName = item.exerciseName
    }
  }

  // 3. Map notes to notesAr if notesAr is absent
  if (!item.notesAr && typeof item.notes === 'string') {
    item.notesAr = item.notes
  }

  // 4. Parse customName if it contains "(English)" or "[قيد المراجعة]"
  if (typeof item.customName === 'string') {
    const compoundMatch = item.customName.match(
      /^(.+?)\s*\(([^)]+)\)(?:\s*\[([^\]]+)\])?$/,
    )
    if (compoundMatch) {
      item.customName = compoundMatch[1].trim()
      if (!item.nameEn) {
        item.nameEn = compoundMatch[2].trim()
      }
      if (
        compoundMatch[3]?.includes('مراجعة') ||
        compoundMatch[3]?.includes('review')
      ) {
        item.needsReview = true
      }
    }
  }

  // 5. Parse string sets (e.g. "3" -> 3)
  if (typeof item.sets === 'string') {
    const parsed = parseInt(item.sets, 10)
    if (!isNaN(parsed)) {
      item.sets = parsed
    }
  } else if (typeof item.sets !== 'number') {
    item.sets = 3
  }

  // 6. Parse string or range reps (e.g. "8-12", "10-12", "8")
  if (typeof item.reps === 'string') {
    const trimmed = (item.reps as string).trim()
    const rangeMatch = trimmed.match(/^(\d+)\s*[-–—]\s*(\d+)$/)
    if (rangeMatch) {
      const min = parseInt(rangeMatch[1], 10)
      const max = parseInt(rangeMatch[2], 10)
      if (!isNaN(min) && !isNaN(max)) {
        item.repsMin = typeof item.repsMin === 'number' ? item.repsMin : min
        item.repsMax = typeof item.repsMax === 'number' ? item.repsMax : max
        item.reps = Math.round((min + max) / 2)
      }
    } else {
      const parsed = parseInt(trimmed, 10)
      if (!isNaN(parsed)) {
        item.reps = parsed
      }
    }
  }

  // 7. Parse string repsMin, repsMax, restSeconds
  if (typeof item.repsMin === 'string') {
    const p = parseInt(item.repsMin, 10)
    if (!isNaN(p)) item.repsMin = p
  }
  if (typeof item.repsMax === 'string') {
    const p = parseInt(item.repsMax, 10)
    if (!isNaN(p)) item.repsMax = p
  }
  if (typeof item.restSeconds === 'string') {
    const p = parseInt(item.restSeconds, 10)
    if (!isNaN(p)) item.restSeconds = p
  }

  // 8. AMRAP with 0 or null reps, and zero repsMin
  if (item.amrap === true) {
    if (item.reps === 0 || item.reps === undefined || item.reps === '0') {
      item.reps = null
    }
    if (item.repsMin === 0 || item.repsMin === '0') {
      delete item.repsMin
    }
  }
  if (item.repsMin === 0 || item.repsMin === '0') {
    delete item.repsMin
  }

  return item
}

/**
 * Resolves an exercise key against Catalog, Aliases, and All exercises.
 */
export function resolveExerciseKey(
  candidateId: string | null | undefined,
  nameHint?: string,
): {
  canonicalId: string | null
  isCatalog: boolean
  isCustom: boolean
  matchedName?: string
  matchedNameEn?: string
} {
  if (!candidateId) {
    if (nameHint) {
      const hint = nameHint.trim().toLowerCase()
      const foundInCatalog = CATALOG_EXERCISES.find(
        (c) =>
          c.name?.toLowerCase() === hint ||
          c.nameEn?.toLowerCase() === hint ||
          c.nameAr === hint,
      )
      if (foundInCatalog) {
        return {
          canonicalId: foundInCatalog.id,
          isCatalog: true,
          isCustom: false,
          matchedName: foundInCatalog.nameAr,
          matchedNameEn: foundInCatalog.nameEn || foundInCatalog.name,
        }
      }
    }
    return { canonicalId: null, isCatalog: false, isCustom: true }
  }

  const rawKey = candidateId.trim()
  const alias = EXERCISE_ALIASES[rawKey] || rawKey

  // Check Catalog first
  const catalogMatch = CATALOG_EXERCISES.find(
    (c) => c.id === alias || c.id === rawKey,
  )
  if (catalogMatch) {
    return {
      canonicalId: catalogMatch.id,
      isCatalog: true,
      isCustom: false,
      matchedName: catalogMatch.nameAr,
      matchedNameEn: catalogMatch.nameEn || catalogMatch.name,
    }
  }

  // Check All exercises (legacy)
  const legacyMatch = ALL_EXERCISES.find(
    (e) => e.id === alias || e.id === rawKey,
  )
  if (legacyMatch) {
    return {
      canonicalId: legacyMatch.id,
      isCatalog: false,
      isCustom: false,
      matchedName: legacyMatch.nameAr,
      matchedNameEn: legacyMatch.nameEn || legacyMatch.name,
    }
  }

  // If it's a placeholder-*, check if the inner name matches catalog
  if (rawKey.startsWith('placeholder-')) {
    const slug = rawKey
      .replace(/^placeholder-/, '')
      .replace(/[-_]/g, ' ')
      .toLowerCase()
    const found = CATALOG_EXERCISES.find(
      (c) =>
        c.name?.toLowerCase().includes(slug) || c.id.toLowerCase() === slug,
    )
    if (found) {
      return {
        canonicalId: found.id,
        isCatalog: true,
        isCustom: false,
        matchedName: found.nameAr,
        matchedNameEn: found.nameEn || found.name,
      }
    }
  }

  return { canonicalId: rawKey, isCatalog: false, isCustom: true }
}

/**
 * Main Program Importer function for TASK G4 Part 3.
 */
export function importProgramFromJson(
  rawInput: string,
  options: ProgramImporterOptions = {},
): ImportResult {
  const errors: string[] = []
  const warnings: string[] = []
  const diagnostics: ImportItemDiagnostic[] = []

  const jsonText = extractJsonFromText(rawInput)
  if (!jsonText) {
    return {
      success: false,
      diagnostics: [],
      errors: ['لم يتم العثور على نص أو كود JSON في المدخل.'],
      warnings: [],
      stats: {
        daysCount: 0,
        totalItems: 0,
        matchedItems: 0,
        customItems: 0,
        limitationConflicts: 0,
      },
    }
  }

  let parsedRaw: unknown
  try {
    parsedRaw = JSON.parse(jsonText)
  } catch (err) {
    return {
      success: false,
      diagnostics: [],
      errors: [formatJsonSyntaxError(err, jsonText)],
      warnings: [],
      stats: {
        daysCount: 0,
        totalItems: 0,
        matchedItems: 0,
        customItems: 0,
        limitationConflicts: 0,
      },
    }
  }

  const candidateObject =
    parsedRaw && typeof parsedRaw === 'object' && 'program' in parsedRaw
      ? (parsedRaw as { program: unknown }).program
      : parsedRaw

  if (!candidateObject || typeof candidateObject !== 'object') {
    return {
      success: false,
      diagnostics: [],
      errors: ['الملف لا يحتوي على كائن جدول تدريبي صالح.'],
      warnings: [],
      stats: {
        daysCount: 0,
        totalItems: 0,
        matchedItems: 0,
        customItems: 0,
        limitationConflicts: 0,
      },
    }
  }

  const preProcessed = { ...(candidateObject as Record<string, unknown>) }
  preProcessed.title =
    (preProcessed.title as string) ||
    (preProcessed.name as string) ||
    'برنامج تدريبي'
  if (!preProcessed.trainingDaysPerWeek && Array.isArray(preProcessed.days)) {
    preProcessed.trainingDaysPerWeek = preProcessed.days.length
  }
  if (Array.isArray(preProcessed.days)) {
    preProcessed.days = preProcessed.days.map(
      (day: unknown, dayIdx: number) => {
        if (!day || typeof day !== 'object') return day
        const d = { ...(day as Record<string, unknown>) }
        d.name =
          (d.name as string) || (d.labelAr as string) || `اليوم ${dayIdx + 1}`
        d.labelAr =
          (d.labelAr as string) || (d.name as string) || `اليوم ${dayIdx + 1}`
        const itemArrays = [
          'warmup',
          'exercises',
          'controlBlock',
          'cooldown',
          'pullPrep',
        ] as const
        for (const key of itemArrays) {
          if (Array.isArray(d[key])) {
            d[key] = (d[key] as Array<Record<string, unknown>>).map((item) =>
              item && typeof item === 'object' ? cleanItem(item) : item,
            )
          }
        }
        return d
      },
    )
  }

  const zodResult = ProgramImportSchema.safeParse(preProcessed)
  if (!zodResult.success) {
    for (const issue of zodResult.error.issues) {
      const pathStr = issue.path.join(' ◂ ')
      errors.push(`خطأ في الحقل (${pathStr}): ${issue.message}`)
    }
    return {
      success: false,
      diagnostics: [],
      errors,
      warnings,
      stats: {
        daysCount: 0,
        totalItems: 0,
        matchedItems: 0,
        customItems: 0,
        limitationConflicts: 0,
      },
    }
  }

  const rawProgram: ImportedProgram = zodResult.data
  let totalItems = 0
  let matchedItems = 0
  let customItems = 0
  let limitationConflicts = 0

  const normalizedDays: ProgramDay[] = rawProgram.days.map(
    (day: ImportedDay, dayIdx: number) => {
      const dayName = day.labelAr || day.name || `اليوم ${dayIdx + 1}`

      const processItems = (
        items: ImportedItem[] | undefined,
        defaultSection: 'warmup' | 'primary' | 'cooldown' | 'flexibility_core',
      ): ProgramExercise[] => {
        if (!items || items.length === 0) return []
        return items.map((item, itemIdx) => {
          totalItems++
          const resolution = resolveExerciseKey(
            item.exerciseId,
            item.customName || item.nameEn,
          )
          const effectiveId =
            resolution.canonicalId ||
            item.exerciseId ||
            `custom-${dayIdx}-${itemIdx}`
          const displayName =
            item.customName ||
            resolution.matchedName ||
            item.nameEn ||
            effectiveId

          if (resolution.isCatalog) {
            matchedItems++
          } else {
            customItems++
          }

          const tags = getExerciseTags(effectiveId, options.limitations)
          let status: ImportItemDiagnostic['status'] = resolution.isCatalog
            ? 'matched'
            : 'custom'

          const hasHigh = tags.some((t) => t.level === 'high')
          const hasMod = tags.some((t) => t.level === 'moderate')
          const hasUnreviewed = tags.some((t) => t.level === 'unreviewed')

          if (hasHigh) {
            status = 'danger'
            limitationConflicts++
          } else if (hasMod) {
            status = 'warning'
            limitationConflicts++
          } else if (hasUnreviewed) {
            status = 'unreviewed'
          }

          diagnostics.push({
            dayName,
            exerciseName: displayName,
            exerciseId: effectiveId,
            status,
            tags,
          })

          const catalogMatch = ALL_EXERCISES.find((e) => e.id === effectiveId)

          let executionSteps =
            item.stepsAr ||
            (typeof item.execution === 'string'
              ? [item.execution]
              : item.execution)
          if (
            (!executionSteps || executionSteps.length === 0) &&
            catalogMatch?.steps_ar &&
            catalogMatch.steps_ar.length > 0
          ) {
            executionSteps = catalogMatch.steps_ar
          } else if (
            (!executionSteps || executionSteps.length === 0) &&
            catalogMatch?.howToStepsAr &&
            catalogMatch.howToStepsAr.length > 0
          ) {
            executionSteps = catalogMatch.howToStepsAr
          }
          if (!executionSteps || executionSteps.length === 0) {
            executionSteps = [
              '1. اضبط الجهاز والوضعية الابتدائية وثبّت الجذع واستقامة الظهر.',
              '2. تحكّم في مرحلة النزول بمدى حركي كامل دون تأرجح أو اهتزاز.',
              '3. ادفع/اسحب بقوة مع زفير مركز واعتصر العضلة المستهدفة في قمة الحركة.',
            ]
          }

          let targetMuscles =
            item.targetMusclesAr ||
            (item.targetMuscle ? [item.targetMuscle] : undefined)
          if (
            (!targetMuscles || targetMuscles.length === 0) &&
            catalogMatch?.targetMusclesAr &&
            catalogMatch.targetMusclesAr.length > 0
          ) {
            targetMuscles = catalogMatch.targetMusclesAr
          } else if (
            (!targetMuscles || targetMuscles.length === 0) &&
            catalogMatch?.target_ar
          ) {
            targetMuscles = [catalogMatch.target_ar]
          } else if (
            catalogMatch?.targetMusclesAr &&
            catalogMatch.targetMusclesAr.length > 0
          ) {
            // Enforce verified anatomical catalog targets over AI hallucinations
            targetMuscles = catalogMatch.targetMusclesAr
          }
          const resolvedCustomName =
            item.customName ||
            item.name ||
            resolution.matchedName ||
            catalogMatch?.nameAr ||
            undefined
          const resolvedNameEn =
            item.nameEn ||
            resolution.matchedNameEn ||
            catalogMatch?.nameEn ||
            catalogMatch?.name ||
            undefined

          const mediaUrl = item.imageUrl || item.image || item.gifUrl
          const targetExerciseSearch =
            resolvedNameEn || resolvedCustomName || 'تمرين رياضي'
          const effectiveVideoUrl =
            item.videoUrl && item.videoUrl.trim() !== ''
              ? item.videoUrl.trim()
              : `https://www.youtube.com/results?search_query=${encodeURIComponent(targetExerciseSearch + ' exercise form tutorial')}`

          const exObj: ProgramExercise = {
            exerciseId: effectiveId,
            sets: item.sets,
            reps: item.reps ?? item.repsMin ?? 10,
            restSeconds: item.restSeconds ?? 90,
            unit: item.unit,
            repsMin: item.repsMin,
            repsMax: item.repsMax,
            perSide: item.perSide,
            amrap: item.amrap,
            rpe: item.rpe,
            notes: item.notesAr || item.notes,
            section: (item.section as ExerciseSection) || defaultSection,
            customName: resolvedCustomName,
            nameEn: resolvedNameEn,
            needsReview: item.needsReview || resolution.isCustom,
            imageUrl: item.imageUrl || item.image,
            gifUrl: item.gifUrl,
            videoUrl: effectiveVideoUrl,
            stepsAr: executionSteps,
            targetMusclesAr: targetMuscles,
            understandingAr: item.understandingAr || item.benefitAr,
            benefitAr: item.benefitAr,
            personalNote: item.personalNote,
            measurementType: item.measurementType as MeasurementType,
          }

          if (item.targetSubMuscleAr) {
            exObj.targetSubMuscleAr = item.targetSubMuscleAr
          }

          // Automatically preserve full rich data in exercise overrides for 100% data fidelity
          const overrideData: ExerciseOverride = {
            exerciseId: effectiveId,
            nameAr: resolvedCustomName,
            nameEn: resolvedNameEn,
            measurementType: item.measurementType as MeasurementType,
            videoUrl: effectiveVideoUrl,
            benefitAr: item.understandingAr || item.benefitAr,
            howToStepsAr: executionSteps,
            personalNote: item.personalNote,
            muscles: Array.isArray(item.muscles)
              ? (item.muscles as ExerciseMuscleTarget[])
              : undefined,
            media: mediaUrl
              ? {
                  kind:
                    item.gifUrl || mediaUrl.endsWith('.gif')
                      ? 'external-gif'
                      : 'external-image',
                  url: mediaUrl,
                  updatedAt: Date.now(),
                }
              : undefined,
          }
          void saveExerciseOverride(overrideData).catch(() => {})

          return exObj
        })
      }

      const warmupExercises = processItems(day.warmup, 'warmup')
      const primaryExercises = processItems(day.exercises, 'primary')
      const cooldownExercises = processItems(day.cooldown, 'cooldown')
      const pullPrepExercises = processItems(day.pullPrep, 'warmup')
      const controlExercises = processItems(day.controlBlock, 'primary')

      // Avoid duplicating warmup or cooldown exercises if day.exercises is already a combined routine
      const hasWarmupInExercises =
        warmupExercises.length > 0 &&
        primaryExercises.some(
          (pe) =>
            pe.section === 'warmup' ||
            warmupExercises.some((w) => w.exerciseId === pe.exerciseId),
        )
      const hasCooldownInExercises =
        cooldownExercises.length > 0 &&
        primaryExercises.some(
          (pe) =>
            pe.section === 'cooldown' ||
            pe.section === 'flexibility_core' ||
            cooldownExercises.some((c) => c.exerciseId === pe.exerciseId),
        )

      const combinedExercises: ProgramExercise[] = [
        ...(hasWarmupInExercises ? [] : warmupExercises),
        ...pullPrepExercises,
        ...primaryExercises,
        ...controlExercises,
        ...(hasCooldownInExercises ? [] : cooldownExercises),
      ]

      const programDay: ProgramDay = {
        id: day.id || `day-${dayIdx + 1}`,
        dayIndex: day.dayIndex ?? dayIdx,
        labelAr: dayName,
        focus: day.focus || 'تمارين متنوعة',
        kind: day.kind || 'strength',
        exercises: combinedExercises,
        warmup: warmupExercises,
        pullPrep: pullPrepExercises,
        controlBlock: controlExercises,
        cooldown: cooldownExercises,
        cardio: (day.cardio || day.cardioConfig) as CardioConfig | undefined,
        cardioConfig: (day.cardio || day.cardioConfig) as
          CardioConfig | undefined,
      }

      return programDay
    },
  )

  const finalProgram: WorkoutProgram = {
    id: rawProgram.id || `imported-${Date.now()}`,
    createdAt: rawProgram.createdAt || Date.now(),
    title: rawProgram.title || rawProgram.name || 'برنامج تدريبي',
    primaryGoal: (rawProgram.primaryGoal as Goal) || 'hypertrophy',
    trainingDaysPerWeek:
      rawProgram.trainingDaysPerWeek || normalizedDays.length,
    splitType: (rawProgram.splitType as WorkoutSplitType) || 'custom',
    days: normalizedDays,
    isCustom: true,
  }

  if (limitationConflicts > 0) {
    warnings.push(
      `تنبيه: يحتوي الجدول على ${limitationConflicts} تمريناً يتعارض أو يشكل حملاً على مناطق إصاباتك المسجلة.`,
    )
  }

  return {
    success: true,
    program: finalProgram,
    rawProgram,
    diagnostics,
    errors,
    warnings,
    stats: {
      daysCount: normalizedDays.length,
      totalItems,
      matchedItems,
      customItems,
      limitationConflicts,
    },
  }
}
