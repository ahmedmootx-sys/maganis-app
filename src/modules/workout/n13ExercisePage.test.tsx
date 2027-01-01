import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { ExerciseDetailView } from './ExerciseDetailView.tsx'
import { ExerciseEditSheet } from './ExerciseEditSheet.tsx'
import { importProgramFromJson } from './programImporter.ts'
import {
  resetAllOverrides,
  saveExerciseOverride,
  getExerciseOverride,
} from './exerciseOverrides.ts'
import { getEffectiveExercise } from './exerciseStore.ts'
import { getExerciseMeasureType } from './ActiveWorkoutSession.tsx'
import { plural } from '../../utils/plural.ts'
import type { Exercise, WorkoutProgram } from '../shared/types.ts'

describe('N13: non-catalog exercise pages', () => {
  beforeEach(async () => {
    localStorage.clear()
    await resetAllOverrides()
  })

  it('Defect 2 & 3: importProgramFromJson fills legacy names and builds videoUrl from resolved name', () => {
    const raw = JSON.stringify({
      title: 'برنامج اختبار N13',
      primaryGoal: 'hypertrophy',
      trainingDaysPerWeek: 1,
      days: [
        {
          id: 'day-1',
          dayIndex: 0,
          labelAr: 'اليوم الأول',
          focus: 'شامل',
          kind: 'strength',
          exercises: [
            { exerciseId: 'back-4', sets: 3, reps: 10, restSeconds: 90 },
            { exerciseId: 'core-1', sets: 3, reps: 45, restSeconds: 60 },
            {
              exerciseId: 'Dumbbell_Shrug',
              sets: 3,
              reps: 12,
              restSeconds: 60,
            },
          ],
        },
      ],
    })

    const res = importProgramFromJson(raw)
    expect(res.success).toBe(true)
    const items = res.program!.days[0].exercises

    const back4 = items.find((i) => i.exerciseId === 'back-4')!
    expect(back4.customName).toContain('تجديف بالبار')
    expect(back4.nameEn).toBe('Bent Over Barbell Row')
    expect(decodeURIComponent(back4.videoUrl || '')).toContain(
      'Bent Over Barbell Row',
    )
    expect(back4.videoUrl).not.toContain('back-4')

    const core1 = items.find((i) => i.exerciseId === 'core-1')!
    expect(core1.customName).toContain('بلانك')
    expect(core1.nameEn).toBe('Plank')
    expect(decodeURIComponent(core1.videoUrl || '')).toContain('Plank')
    expect(core1.videoUrl).not.toContain('core-1')

    const shrug = items.find((i) => i.exerciseId === 'Dumbbell_Shrug')!
    expect(shrug.customName).toContain('هز أكتاف')
    expect(shrug.nameEn).toBe('Dumbbell Shrug')
    expect(decodeURIComponent(shrug.videoUrl || '')).toContain('Dumbbell Shrug')
  })

  it('Defect 2: ExerciseDetailView resolves legacy names and never displays raw ids', () => {
    const program: WorkoutProgram = {
      id: 'p1',
      createdAt: Date.now(),
      title: 'برنامج',
      primaryGoal: 'hypertrophy',
      trainingDaysPerWeek: 1,
      days: [
        {
          id: 'd1',
          dayIndex: 0,
          labelAr: 'اليوم 1',
          focus: 'ظهر',
          kind: 'strength',
          exercises: [
            { exerciseId: 'back-4', sets: 3, reps: 10, restSeconds: 90 },
            { exerciseId: 'core-1', sets: 3, reps: 45, restSeconds: 60 },
            {
              exerciseId: 'Dumbbell_Shrug',
              sets: 3,
              reps: 12,
              restSeconds: 60,
            },
          ],
        },
      ],
    }

    const r1 = render(
      <ExerciseDetailView exerciseId="back-4" program={program} />,
    )
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain(
      'تجديف بالبار',
    )
    r1.unmount()

    const r2 = render(
      <ExerciseDetailView exerciseId="core-1" program={program} />,
    )
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain(
      'بلانك',
    )
    r2.unmount()

    const r3 = render(
      <ExerciseDetailView exerciseId="Dumbbell_Shrug" program={program} />,
    )
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain(
      'هز أكتاف',
    )
    r3.unmount()

    // Unknown id with no names falls back to "تمرين بدون اسم"
    const r4 = render(<ExerciseDetailView exerciseId="unknown-xyz-999" />)
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
      'تمرين بدون اسم',
    )
    r4.unmount()
  })

  it('Defect 4: plural helper formats 1, 2, 3-10, and 11+ sets and reps properly', () => {
    expect(plural(1, 'set')).toBe('مجموعة واحدة')
    expect(plural(2, 'set')).toBe('مجموعتان')
    expect(plural(3, 'set')).toBe('3 مجموعات')
    expect(plural(10, 'set')).toBe('10 مجموعات')
    expect(plural(11, 'set')).toBe('11 مجموعة')

    expect(plural(1, 'تكرار')).toBe('تكرار واحد')
    expect(plural(2, 'تكرار')).toBe('تكراران')
    expect(plural(5, 'تكرار')).toBe('5 تكرارات')
    expect(plural(12, 'تكرار')).toBe('12 تكرارًا')
  })

  it('Defect 5: non-catalog ExerciseDetailView and getEffectiveExercise apply overrides', async () => {
    await saveExerciseOverride({
      exerciseId: 'back-4',
      nameAr: 'تجديف معدل بالبار',
      personalNote: 'ثبّت الحوض جيداً',
    })

    const eff = getEffectiveExercise('back-4')
    expect(eff).not.toBeNull()
    expect(eff?.nameAr).toBe('تجديف معدل بالبار')
    expect(eff?.personalNote).toBe('ثبّت الحوض جيداً')

    render(<ExerciseDetailView exerciseId="back-4" />)
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
      'تجديف معدل بالبار',
    )
    expect(screen.getByText('ثبّت الحوض جيداً')).toBeTruthy()
  })

  it('Defect 6: editing only name in ExerciseEditSheet does not overwrite measurementType or defaults', async () => {
    const armCircles: Exercise = {
      id: 'custom-arm-circles',
      name: 'Arm Circles',
      nameEn: 'Arm Circles',
      nameAr: 'دوائر الذراعين',
      descriptionAr: '',
      category: 'shoulders',
      difficulty: 'beginner',
      equipment: 'bodyweight',
      measurementType: 'reps',
    }

    const r1 = render(
      <ExerciseEditSheet isOpen onClose={() => {}} exercise={armCircles} />,
    )
    const input = document.querySelector('#edit-name-ar') as HTMLInputElement
    fireEvent.change(input, { target: { value: 'دوائر الذراعين المعدل' } })
    fireEvent.click(screen.getByText('حفظ التعديلات'))

    await waitFor(() => {
      const ov = getExerciseOverride('custom-arm-circles')
      expect(ov).toBeDefined()
      expect(ov?.nameAr).toBe('دوائر الذراعين المعدل')
      expect(ov?.measurementType).toBeUndefined()
      expect(ov?.environment).toBeUndefined()
      expect(ov?.perSide).toBeUndefined()
      expect(ov?.imageMode).toBeUndefined()
    })

    // ActiveWorkoutSession keeps bodyweight (reps) input type
    expect(
      getExerciseMeasureType(
        armCircles,
        null,
        {
          exerciseId: 'custom-arm-circles',
          sets: 1,
          reps: 10,
          restSeconds: 30,
          measurementType: 'reps',
        },
        'custom-arm-circles',
      ),
    ).toBe('bodyweight')
    r1.unmount()

    const singleLeg: Exercise = {
      id: 'custom-single-leg-balance',
      name: 'Single Leg Balance',
      nameEn: 'Single Leg Balance',
      nameAr: 'ثبات على ساق واحدة',
      descriptionAr: '',
      category: 'legs',
      difficulty: 'beginner',
      equipment: 'bodyweight',
      measurementType: 'duration',
    }

    const r2 = render(
      <ExerciseEditSheet isOpen onClose={() => {}} exercise={singleLeg} />,
    )
    const input2 = document.querySelector('#edit-name-ar') as HTMLInputElement
    fireEvent.change(input2, { target: { value: 'ثبات ساق معدّل' } })
    fireEvent.click(screen.getByText('حفظ التعديلات'))

    await waitFor(() => {
      const ov2 = getExerciseOverride('custom-single-leg-balance')
      expect(ov2?.nameAr).toBe('ثبات ساق معدّل')
      expect(ov2?.measurementType).toBeUndefined()
    })

    expect(
      getExerciseMeasureType(
        singleLeg,
        null,
        {
          exerciseId: 'custom-single-leg-balance',
          sets: 1,
          reps: 30,
          restSeconds: 30,
          measurementType: 'duration',
        },
        'custom-single-leg-balance',
      ),
    ).toBe('timed')
    r2.unmount()
  })
})
