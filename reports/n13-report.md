# N13 Report: Non-catalog exercise pages

Branch: `fix/n13-exercise-page` (branched from `main` at `4a9cc2f`; no N9 branch was present on origin, so Defect 1 was fixed here).

## Defect Summary

### Defect 1: Fallback exercise page cannot scroll and clips the bottom

- **Red evidence** — browser test (headless Chromium, 360x800 & 360x640, DPR 2, `vite preview`, `qa/n13-exercise-page.mjs` on `4a9cc2f`): 9/41 pages failed at both viewports with `scrollers=0`, `rootClipped=true` (`clientHeight=726`, `scrollHeight=796..816` at 360x800, clearance `-64px` to `-84px`; `clientHeight=566`, `scrollHeight=796..816` at 360x640, clearance `-224px` to `-244px`). All 32 catalog pages passed.
- **Fix**: Wrapped the fallback branch of `src/modules/workout/ExerciseDetailView.tsx` in the same `.screen-container` -> `.screen-content.exercise-detail-container` structure as catalog pages, removed inline layout styles from `.screen-container`, and added `paddingBottom: 'calc(var(--nav-height, 64px) + var(--safe-area-bottom, 16px) + 32px)'`.
- **Green evidence** — browser test (headless Chromium, 360x800 & 360x640, `qa/n13-exercise-page.mjs`): 41/41 pages pass with a single vertical scroller and `98 px` clearance above the bottom bar (minimum required: `16 px`).
- **Not done**: Phone screenshot verification is not verified.

### Defect 2: Title shows raw exercise id

- **Red evidence** — browser test (headless Chromium, 360x800 on `4a9cc2f`): `back-4` rendered `"back 4"`, `core-1` rendered `"core 1"`, `Dumbbell_Shrug` rendered `"Dumbbell Shrug"`, `shoulder-1` rendered `"shoulder 1"`.
- **Fix**:
  1. Added `resolveExerciseBase` in `src/modules/workout/exerciseStore.ts` (checks custom exercises, `catalog-v1.json`, `legacy-exercises.json`, program item, then override stub). Used it in `ExerciseDetailView.tsx` fallback branch before any fallback; removed `exerciseId.replace(/[-_]/g, ' ')` and set last-resort title to `"تمرين بدون اسم"`.
  2. Updated `resolveExerciseKey` and `importProgramFromJson` in `src/modules/workout/programImporter.ts` to also return `matchedNameEn` and copy resolved Arabic/English names into `customName`/`nameEn` (and override `nameAr`/`nameEn`) when omitted by the imported JSON.
- **Green evidence** — vitest (`src/modules/workout/n13ExercisePage.test.tsx`) and browser test (headless Chromium, 360x800):
  - `back-4` -> `"تجديف بالبار منحنياً"`
  - `core-1` -> `"بلانك ثبات للجذع والكور"`
  - `Dumbbell_Shrug` -> `"هز أكتاف بالدمبل للترابيس"`
  - `shoulder-1` -> `"ضغط كتف عسكري بالبار واقفاً"`
  - Unknown id without names -> `"تمرين بدون اسم"` (vitest)
- **Not done**: Phone verification is not verified.

### Defect 3: Video link built from raw exercise id

- **Red evidence** — browser test (headless Chromium, 360x800 on `4a9cc2f`): `back-4` linked to `search_query=back 4 exercise form tutorial`, `core-1` linked to `search_query=core 1 exercise form tutorial`.
- **Fix**: Built search queries from the resolved English name (or Arabic name if no English name exists) in both `programImporter.ts` and `ExerciseDetailView.tsx`, never from the raw id.
- **Green evidence** — vitest (`n13ExercisePage.test.tsx`) and browser test (headless Chromium, 360x800):
  - `back-4` -> `search_query=Bent Over Barbell Row exercise form tutorial`
  - `core-1` -> `search_query=Plank exercise form tutorial`
  - `Dumbbell_Shrug` -> `search_query=Dumbbell Shrug exercise form tutorial`
- **Not done**: External YouTube app navigation on device is not verified.

### Defect 4: Un-pluralized sets and reps ("1 مجموعات")

- **Red evidence** — browser test (headless Chromium, 360x800 on `4a9cc2f`): 1-set warmup rendered `"1 مجموعات"` instead of `"مجموعة واحدة"`.
- **Fix**: Used `plural(n, 'set')` and `plural(n, 'تكرار')` from `src/utils/plural.ts` in the fallback prescription tile of `ExerciseDetailView.tsx`. Updated two old assertions in `exercisePageLayout.test.tsx` (`"12 تكرار"` -> `"12 تكرارًا"`, `"8 - 12 تكرار"` -> `"8 - 12 تكرارًا"`).
- **Green evidence** — vitest (`n13ExercisePage.test.tsx`: 1/2/3/10/11 sets and 1/2/5/12 reps) and browser test (headless Chromium, 360x800): 1-set warmup renders `"مجموعة واحدة"`.
- **Not done**: Other screens listed in the pre-existing `plural.test.ts` warning output were out of scope for N13.

### Defect 5: Edits and images of non-catalog exercises saved but never shown

- **Red evidence** — browser test (headless Chromium, 360x800 on `4a9cc2f`): editing name and uploading PNG on `back-4`, `core-1`, and `custom-arm-circles` closed the sheet without showing the new name or `<img>` before reload, after reload, or on the day row.
- **Fix**:
  - Updated `getEffectiveExercise` in `src/modules/workout/exerciseStore.ts` to use `resolveExerciseBase` (so legacy exercises and overridden custom exercises resolve across all callers: detail view, day list, active session, thumbs, history, reports, dashboard).
  - Updated `ExerciseDetailView.tsx` fallback branch to merge overrides via `selectEffectiveExercise`, subscribe via `useEffectiveExercise`, and render `ExerciseMediaCard` (with `showPlaceholderIfEmpty`), `benefitAr`, `mechanicsAr`, `howToStepsAr`, and `personalNote`.
  - Catalog page layout was not changed.
- **Green evidence** — vitest (`n13ExercisePage.test.tsx`) and browser test (headless Chromium, 360x800): for `back-4`, `core-1`, and `custom-arm-circles`, the new name and uploaded `data:image` `<img>` render before reload, persist after reload, and the new name renders on `#/training/day/0`.
- **Not done**: Active session card image, library thumbnail, and history row browser E2E checks for these 3 ids are not verified in Playwright.

### Defect 6: Edit sheet overwrites `measurementType` and defaults on unrelated edits

- **Red evidence** — browser test (headless Chromium, 360x800 on `4a9cc2f`): editing only the name of `custom-arm-circles` (`reps`) and `custom-single-leg-balance` (`duration`) wrote `measurementType: "weight"` into `maganis:exercise_overrides`.
- **Fix**:
  - Passed `aiExercise.effective` (including real `measurementType`, `perSide`, `equipment`, `benefitAr`, `mechanicsAr`, `howToStepsAr`, `muscles`, `videoUrl`, `imageUrl`, `gifUrl`) from `ExerciseDetailView.tsx` to `ExerciseEditSheet`.
  - Updated `ExerciseEditSheet.tsx` `handleSave` to start from the existing override and only write fields that actually changed (dirty tracking); never writes `measurementType`, `environment`, `perSide`, or `imageMode` unless changed. Also added `environment` and `perSide` to the `isDirty` memo dependencies.
- **Green evidence** — vitest (`n13ExercisePage.test.tsx`) and browser test (headless Chromium, 360x800): editing only the name leaves `measurementType` as `undefined` for both `custom-arm-circles` and `custom-single-leg-balance`. Vitest also confirms `getExerciseMeasureType` returns `'bodyweight'` and `'timed'` respectively.
- **Not done**: Full interactive workout session UI flow on phone is not verified.

## 41 Exercise IDs — Before vs After

Measured with `qa/n13-exercise-page.mjs` — browser test (headless Chromium, DPR 2, `vite preview`).

| ID                           | Title before (360x800)                 | Clip before (360x800) | Title after                            | Clip after (360x800)   | Clip after (360x640)   |
| ---------------------------- | -------------------------------------- | --------------------- | -------------------------------------- | ---------------------- | ---------------------- |
| `custom-arm-circles`         | دوائر الذراعين للإحماء                 | 100 px                | دوائر الذراعين للإحماء                 | 0 px (98 px clearance) | 0 px (98 px clearance) |
| `custom-single-leg-balance`  | ثبات على ساق واحدة                     | 100 px                | ثبات على ساق واحدة                     | 0 px (98 px clearance) | 0 px (98 px clearance) |
| `custom-hip-flexor-standing` | إطالة مثنيات الورك وقوفاً              | 100 px                | إطالة مثنيات الورك وقوفاً              | 0 px (98 px clearance) | 0 px (98 px clearance) |
| `back-4`                     | back 4                                 | 80 px                 | تجديف بالبار منحنياً                   | 0 px (98 px clearance) | 0 px (98 px clearance) |
| `core-1`                     | core 1                                 | 80 px                 | بلانك ثبات للجذع والكور                | 0 px (98 px clearance) | 0 px (98 px clearance) |
| `Dumbbell_Shrug`             | Dumbbell Shrug                         | 80 px                 | هز أكتاف بالدمبل للترابيس              | 0 px (98 px clearance) | 0 px (98 px clearance) |
| `shoulder-1`                 | shoulder 1                             | 80 px                 | ضغط كتف عسكري بالبار واقفاً            | 0 px (98 px clearance) | 0 px (98 px clearance) |
| `custom-parallel-dips`       | متوازي للصدر والترايسبس                | 100 px                | متوازي للصدر والترايسبس                | 0 px (98 px clearance) | 0 px (98 px clearance) |
| `custom-wrist-curl`          | ثني الرسغ بالدمبل                      | 100 px                | ثني الرسغ بالدمبل                      | 0 px (98 px clearance) | 0 px (98 px clearance) |
| `bench`                      | ضغط البنش بالبار                       | 0 px                  | ضغط البنش بالبار                       | 0 px (98 px clearance) | 0 px (98 px clearance) |
| `pullup`                     | العقلة                                 | 0 px                  | العقلة                                 | 0 px (98 px clearance) | 0 px (98 px clearance) |
| `onearmrow`                  | تجديف بالدمبل بذراع واحدة              | 0 px                  | تجديف بالدمبل بذراع واحدة              | 0 px (98 px clearance) | 0 px (98 px clearance) |
| `ohp`                        | ضغط كتف بالدمبل (جلوس)                 | 0 px                  | ضغط كتف بالدمبل (جلوس)                 | 0 px (98 px clearance) | 0 px (98 px clearance) |
| `facepull`                   | سحب الحبل نحو الوجه                    | 0 px                  | سحب الحبل نحو الوجه                    | 0 px (98 px clearance) | 0 px (98 px clearance) |
| `bicepcurl`                  | ثني البايسبس بالدمبل                   | 0 px                  | ثني البايسبس بالدمبل                   | 0 px (98 px clearance) | 0 px (98 px clearance) |
| `squat`                      | السكوات الخلفي بالبار                  | 0 px                  | السكوات الخلفي بالبار                  | 0 px (98 px clearance) | 0 px (98 px clearance) |
| `rdl`                        | الرفعة الرومانية                       | 0 px                  | الرفعة الرومانية                       | 0 px (98 px clearance) | 0 px (98 px clearance) |
| `bss`                        | السكوات البلغاري                       | 0 px                  | السكوات البلغاري                       | 0 px (98 px clearance) | 0 px (98 px clearance) |
| `hipthrust`                  | دفع الورك بالبار                       | 0 px                  | دفع الورك بالبار                       | 0 px (98 px clearance) | 0 px (98 px clearance) |
| `calf`                       | رفع السمانة (وقوف)                     | 0 px                  | رفع السمانة (وقوف)                     | 0 px (98 px clearance) | 0 px (98 px clearance) |
| `hkr`                        | رفع الركبتين من التعليق                | 0 px                  | رفع الركبتين من التعليق                | 0 px (98 px clearance) | 0 px (98 px clearance) |
| `incline`                    | ضغط الصدر المائل بالدمبل               | 0 px                  | ضغط الصدر المائل بالدمبل               | 0 px (98 px clearance) | 0 px (98 px clearance) |
| `cablerow`                   | تجديف بالكابل (جلوس)                   | 0 px                  | تجديف بالكابل (جلوس)                   | 0 px (98 px clearance) | 0 px (98 px clearance) |
| `pushupplus`                 | ضغط مع دفعة زيادة                      | 0 px                  | ضغط مع دفعة زيادة                      | 0 px (98 px clearance) | 0 px (98 px clearance) |
| `lateral`                    | رفرفة الكتف الجانبية بالدمبل           | 0 px                  | رفرفة الكتف الجانبية بالدمبل           | 0 px (98 px clearance) | 0 px (98 px clearance) |
| `yraise`                     | رفع الدراعين على شكل Y (نوم على البطن) | 0 px                  | رفع الدراعين على شكل Y (نوم على البطن) | 0 px (98 px clearance) | 0 px (98 px clearance) |
| `legpress`                   | ضغط الرجلين بالجهاز                    | 0 px                  | ضغط الرجلين بالجهاز                    | 0 px (98 px clearance) | 0 px (98 px clearance) |
| `frontsquat`                 | السكوات الأمامي بالبار                 | 0 px                  | السكوات الأمامي بالبار                 | 0 px (98 px clearance) | 0 px (98 px clearance) |
| `legcurl`                    | ثني الرجل على الجهاز (نوم على البطن)   | 0 px                  | ثني الرجل على الجهاز (نوم على البطن)   | 0 px (98 px clearance) | 0 px (98 px clearance) |
| `legext`                     | فرد الركبة على الجهاز                  | 0 px                  | فرد الركبة على الجهاز                  | 0 px (98 px clearance) | 0 px (98 px clearance) |
| `farmer`                     | مشية الفلاح                            | 0 px                  | مشية الفلاح                            | 0 px (98 px clearance) | 0 px (98 px clearance) |
| `sideplank`                  | اللوح الجانبي                          | 0 px                  | اللوح الجانبي                          | 0 px (98 px clearance) | 0 px (98 px clearance) |
| `cgbench`                    | ضغط البنش بقبضة ضيقة                   | 0 px                  | ضغط البنش بقبضة ضيقة                   | 0 px (98 px clearance) | 0 px (98 px clearance) |
| `csrow`                      | تجديف بالدمبل مع سند الصدر             | 0 px                  | تجديف بالدمبل مع سند الصدر             | 0 px (98 px clearance) | 0 px (98 px clearance) |
| `revpec`                     | الفراشة العكسية على الجهاز             | 0 px                  | الفراشة العكسية على الجهاز             | 0 px (98 px clearance) | 0 px (98 px clearance) |
| `tricepsext`                 | تمديد الترايسبس بالدمبل فوق الراس      | 0 px                  | تمديد الترايسبس بالدمبل فوق الراس      | 0 px (98 px clearance) | 0 px (98 px clearance) |
| `wallslide`                  | انزلاق الدراعين على الحيطة مع الرفع    | 0 px                  | انزلاق الدراعين على الحيطة مع الرفع    | 0 px (98 px clearance) | 0 px (98 px clearance) |
| `legswing`                   | أرجحة الرجل                            | 0 px                  | أرجحة الرجل                            | 0 px (98 px clearance) | 0 px (98 px clearance) |
| `hipcircles`                 | دوائر الورك (وقوف)                     | 0 px                  | دوائر الورك (وقوف)                     | 0 px (98 px clearance) | 0 px (98 px clearance) |
| `catcow`                     | القطة والبقرة                          | 0 px                  | القطة والبقرة                          | 0 px (98 px clearance) | 0 px (98 px clearance) |
| `spinalrot`                  | لفّ العمود الفقري (وقوف)               | 0 px                  | لفّ العمود الفقري (وقوف)               | 0 px (98 px clearance) | 0 px (98 px clearance) |

## Gates & Checks Run Locally

- `vitest` (`n13ExercisePage.test.tsx`, `exercisePageLayout.test.tsx`, `exerciseOverrides.test.ts`, `exerciseImportsGuard.test.ts`, `plural.test.ts`): **36/36 passed**
- `browser test (headless Chromium, 360x800 & 360x640)` (`qa/n13-exercise-page.mjs`): **0 failures**
- `typecheck`: **PASS (exit 0)**
- `lint`: **PASS (0 errors, 17 pre-existing warnings)**
- `gate-brand-name`: **PASS**
- `gate-base-path`: **PASS**
- `gate-no-raw-vibrate`: **PASS**
- `gate-no-personal-data`: **PASS**
- `build`: **PASS**
- `check:emoji`: **FAIL (8 pre-existing emojis in untouched `Dashboard.tsx` and `ActiveWorkoutSession.tsx` from `4a9cc2f`)**
- Full `test:coverage` + ratchet / `format:check` across untouched files / CI run: **not verified** yet (see PR checks).

## OWNER PHONE CHECKLIST

لا شيء مؤكد على التليفون لحد ما تبعت لقطات الشاشة:

1. افتح تمرين «بلانك» من صفحة اليوم التدريبي وصوّر الشاشة.
2. انزل لآخر الصفحة وصوّر الشاشة عشان نتأكد إن آخر كارت باين فوق الشريط اللي تحت.
3. افتح تمرين «تجديف بالبار» من صفحة اليوم التدريبي وصوّر الشاشة.
4. انزل لآخر الصفحة وصوّر الشاشة وابعت الأربع صور.
