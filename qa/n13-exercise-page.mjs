/**
 * qa/n13-exercise-page.mjs — Verification for N13:
 * Non-catalog exercise pages (scroll/bottom clearance, legacy names, video links,
 * Arabic pluralization, overrides/image rendering, and edit sheet dirty-tracking).
 *
 * Uses local Chrome channel on Windows when not in CI.
 * Usage:
 *   node qa/n13-exercise-page.mjs
 *   BASE=http://localhost:5196/maganis-app/ node qa/n13-exercise-page.mjs
 */

import { chromium } from 'playwright'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(__dirname, '..')

let BASE = process.env.BASE
let server = null
if (!BASE) {
  const { preview } = await import('vite')
  server = await preview({
    root: rootDir,
    preview: { port: 5196, strictPort: false },
    logLevel: 'error',
  })
  const port = server.httpServer.address().port
  BASE = `http://localhost:${port}/maganis-app/`
}

const persona = JSON.parse(
  fs.readFileSync(
    path.join(rootDir, 'fixtures/persona.synthetic.json'),
    'utf8',
  ),
)
const profileValue = {
  ...(persona.profile || persona),
  schedule: { 0: '0', 1: '0', 2: '0', 3: '0', 4: '0', 5: '0', 6: '0' },
}

const catalog = JSON.parse(
  fs.readFileSync(path.join(rootDir, 'src/data/catalog-v1.json'), 'utf8'),
)
const catalogIds = catalog.exercises.slice(0, 32).map((e) => e.key)

const WARMUP_ITEMS = [
  {
    exerciseId: 'custom-arm-circles',
    customName: 'دوائر الذراعين للإحماء',
    nameEn: 'Arm Circles',
    sets: 1,
    reps: 10,
    repsMin: 10,
    repsMax: 15,
    unit: 'reps',
    measurementType: 'reps',
    restSeconds: 30,
    section: 'warmup',
  },
  {
    exerciseId: 'custom-single-leg-balance',
    customName: 'ثبات على ساق واحدة',
    nameEn: 'Single Leg Balance',
    sets: 1,
    reps: 30,
    unit: 'seconds',
    measurementType: 'duration',
    restSeconds: 30,
    section: 'warmup',
  },
  {
    exerciseId: 'custom-hip-flexor-standing',
    customName: 'إطالة مثنيات الورك وقوفاً',
    nameEn: 'Standing Hip Flexor Stretch',
    sets: 2,
    reps: 30,
    unit: 'seconds',
    measurementType: 'duration',
    restSeconds: 30,
    section: 'warmup',
  },
]

// Exact 9 non-catalog IDs reported in N13 + 32 catalog IDs = 41 unique IDs
const PROGRAM_DAYS = [
  {
    id: 'day-1',
    dayIndex: 0,
    labelAr: 'اليوم الأول — علوي',
    focus: 'صدر وظهر',
    kind: 'strength',
    warmup: WARMUP_ITEMS,
    exercises: [
      ...WARMUP_ITEMS,
      // Legacy IDs WITHOUT customName/nameEn to verify Defect 2 & 3 fallback
      {
        exerciseId: 'back-4',
        sets: 3,
        reps: 10,
        repsMin: 8,
        repsMax: 12,
        restSeconds: 90,
        section: 'primary',
      },
      {
        exerciseId: 'core-1',
        sets: 3,
        reps: 45,
        unit: 'seconds',
        measurementType: 'duration',
        restSeconds: 60,
        section: 'primary',
      },
      {
        exerciseId: 'Dumbbell_Shrug',
        sets: 3,
        reps: 12,
        restSeconds: 60,
        section: 'primary',
      },
      {
        exerciseId: 'shoulder-1',
        sets: 3,
        reps: 12,
        restSeconds: 60,
        section: 'primary',
      },
      {
        exerciseId: 'custom-parallel-dips',
        customName: 'متوازي للصدر والترايسبس',
        nameEn: 'Parallel Bar Dips',
        sets: 3,
        reps: 8,
        unit: 'reps',
        measurementType: 'reps',
        restSeconds: 90,
        section: 'primary',
      },
      {
        exerciseId: 'custom-wrist-curl',
        customName: 'ثني الرسغ بالدمبل',
        nameEn: 'Wrist Curl',
        sets: 3,
        reps: 15,
        unit: 'reps',
        measurementType: 'weight',
        restSeconds: 45,
        section: 'primary',
      },
      ...catalogIds.map((id) => ({
        exerciseId: id,
        sets: 3,
        reps: 10,
        restSeconds: 90,
        section: 'primary',
      })),
    ],
  },
]

const syntheticProgram = {
  id: 'prog-n13-test',
  createdAt: 1760778000000,
  title: 'برنامج اختبار N13',
  primaryGoal: 'hypertrophy',
  trainingDaysPerWeek: 1,
  splitType: 'custom',
  isCustom: true,
  days: PROGRAM_DAYS,
}

const ALL_UNIQUE_IDS = Array.from(
  new Set([
    ...PROGRAM_DAYS[0].warmup.map((x) => x.exerciseId),
    ...PROGRAM_DAYS[0].exercises.map((x) => x.exerciseId),
  ]),
)

// Tiny valid 1x1 PNG buffer for upload tests (resized by canvas in app)
const PNG_DATA = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFElEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

const failures = []
const report = {
  viewports: {},
  defect2And3: {},
  defect4: {},
  defect5: {},
  defect6: {},
}

const check = (ok, msg) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`)
  if (!ok) failures.push(msg)
}

const launchOpts = {
  headless: true,
  args: ['--no-sandbox'],
}
if (process.platform === 'win32' && !process.env.CI) {
  launchOpts.channel = 'chrome'
}

const browser = await chromium.launch(launchOpts)

async function createSeededContext(viewport) {
  const ctx = await browser.newContext({
    viewport,
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  })
  const page = await ctx.newPage()
  await page.goto(BASE, { waitUntil: 'domcontentloaded' })
  await page.evaluate(
    ({ profile, program }) => {
      localStorage.setItem('maganis:profile.active', JSON.stringify(profile))
      localStorage.setItem('maganis:workout.program', JSON.stringify(program))
      localStorage.removeItem('maganis:exercise_overrides')
      localStorage.removeItem('maganis:active_session')
    },
    { profile: profileValue, program: syntheticProgram },
  )
  return { ctx, page }
}

try {
  // --- 1. Defect 1: Scroll & bottom clearance over all 41 IDs at 360x800 and 360x640 ---
  for (const vp of [
    { width: 360, height: 800, label: '360x800' },
    { width: 360, height: 640, label: '360x640' },
  ]) {
    console.log(
      `\n=== Checking ${ALL_UNIQUE_IDS.length} exercise pages at ${vp.label} ===`,
    )
    const { ctx, page } = await createSeededContext({
      width: vp.width,
      height: vp.height,
    })
    const vpResults = []

    for (const id of ALL_UNIQUE_IDS) {
      await page.goto(`${BASE}#/exercise/${encodeURIComponent(id)}`, {
        waitUntil: 'domcontentloaded',
      })
      await page.waitForSelector('.exercise-detail-page', { timeout: 8000 })
      await page.waitForTimeout(80)

      const metrics = await page.evaluate(() => {
        const root = document.querySelector('.exercise-detail-page')
        if (!root) return { missing: true }

        const titleEl = root.querySelector('h1')
        const title = titleEl ? titleEl.textContent.trim() : ''

        const candidates = [root, ...root.querySelectorAll('*')]
        const scrollers = candidates.filter((el) => {
          const st = getComputedStyle(el)
          const oy = st.overflowY
          return (
            (oy === 'auto' || oy === 'scroll') &&
            el.scrollHeight > el.clientHeight + 2
          )
        })

        // Scroll the active scroller (if any) to bottom
        let activeScroller = scrollers[0] || null
        if (activeScroller) {
          activeScroller.scrollTop = activeScroller.scrollHeight
        }

        const nav = document.querySelector('.bottom-nav, nav[aria-label]')
        const navTop = nav
          ? nav.getBoundingClientRect().top
          : window.innerHeight

        // Find last visible card/block inside the detail page
        const contentRoot =
          root.querySelector('.screen-content.exercise-detail-container') ||
          root.querySelector('.screen-content') ||
          root
        const blocks = Array.from(contentRoot.children).filter((el) => {
          const st = getComputedStyle(el)
          return st.display !== 'none' && st.position !== 'fixed'
        })
        const lastBlock = blocks[blocks.length - 1]
        const lastBottom = lastBlock
          ? lastBlock.getBoundingClientRect().bottom
          : root.getBoundingClientRect().bottom

        const clipPx = Math.round(lastBottom - (navTop - 16))
        const rootOverflow = getComputedStyle(root).overflowY
        const rootClipped =
          scrollers.length === 0 && root.scrollHeight > root.clientHeight + 2

        return {
          title,
          scrollerCount: scrollers.length,
          scrollerClass: activeScroller ? activeScroller.className : '',
          rootOverflow,
          rootScrollHeight: root.scrollHeight,
          rootClientHeight: root.clientHeight,
          rootClipped,
          lastBottom: Math.round(lastBottom),
          navTop: Math.round(navTop),
          clearancePx: Math.round(navTop - lastBottom),
          clipPx: clipPx > 0 ? clipPx : 0,
        }
      })

      const scrollOk =
        !metrics.rootClipped &&
        metrics.clearancePx >= 16 &&
        (metrics.scrollerCount === 1 ||
          (metrics.scrollerCount === 0 &&
            metrics.rootScrollHeight <= metrics.rootClientHeight + 2))

      vpResults.push({ id, ...metrics, ok: scrollOk })
      if (!scrollOk) {
        check(
          false,
          `[${vp.label}] ${id}: scrollers=${metrics.scrollerCount}, rootClipped=${metrics.rootClipped} (${metrics.rootClientHeight}/${metrics.rootScrollHeight}), clearance=${metrics.clearancePx}px`,
        )
      }
    }

    const failedCount = vpResults.filter((r) => !r.ok).length
    if (failedCount === 0) {
      check(
        true,
        `[${vp.label}] All ${ALL_UNIQUE_IDS.length} exercise pages scroll cleanly with >=16px clearance`,
      )
    } else {
      console.log(
        `  [${vp.label}] Failed pages: ${failedCount}/${ALL_UNIQUE_IDS.length}`,
      )
    }
    report.viewports[vp.label] = vpResults
    await ctx.close()
  }

  // --- 2. Defect 2, 3, 4: Legacy titles, video URLs, and Arabic pluralization ---
  console.log('\n=== Checking Defects 2, 3, 4 ===')
  const { ctx: ctx2, page: page2 } = await createSeededContext({
    width: 360,
    height: 800,
  })

  const legacyExpect = {
    'back-4': {
      titleContains: 'تجديف بالبار',
      videoContains: 'Bent',
    },
    'core-1': {
      titleContains: 'بلانك',
      videoContains: 'Plank',
    },
    Dumbbell_Shrug: {
      titleContains: 'هز أكتاف',
      videoContains: 'Shrug',
    },
  }

  for (const [id, exp] of Object.entries(legacyExpect)) {
    await page2.goto(`${BASE}#/exercise/${encodeURIComponent(id)}`, {
      waitUntil: 'domcontentloaded',
    })
    await page2.waitForSelector('.exercise-detail-page h1', { timeout: 8000 })
    await page2.waitForTimeout(100)
    const info = await page2.evaluate(() => {
      const h1 = document.querySelector('.exercise-detail-page h1')
      const yt = document.querySelector('a[href*="youtube.com"]')
      return {
        title: h1?.textContent?.trim() || '',
        youtubeHref: yt?.getAttribute('href') || '',
      }
    })
    const titleOk = info.title.includes(exp.titleContains) && info.title !== id
    const videoOk =
      decodeURIComponent(info.youtubeHref).includes(exp.videoContains) &&
      !info.youtubeHref.includes(id)
    report.defect2And3[id] = info
    check(
      titleOk,
      `[Defect 2] ${id} title="${info.title}" (expected to include "${exp.titleContains}")`,
    )
    check(
      videoOk,
      `[Defect 3] ${id} youtubeHref="${decodeURIComponent(info.youtubeHref)}"`,
    )
  }

  // Defect 4: 1-set warmup pluralization on custom-arm-circles
  await page2.goto(`${BASE}#/exercise/custom-arm-circles`, {
    waitUntil: 'domcontentloaded',
  })
  await page2.waitForSelector('.exercise-detail-page', { timeout: 8000 })
  await page2.waitForTimeout(100)
  const pluralText = await page2.evaluate(
    () => document.querySelector('.exercise-detail-page')?.textContent || '',
  )
  const pluralOk =
    pluralText.includes('مجموعة واحدة') && !pluralText.includes('1 مجموعات')
  report.defect4 = {
    hasOneSetArabic: pluralText.includes('مجموعة واحدة'),
    hasBadOneSets: pluralText.includes('1 مجموعات'),
  }
  check(
    pluralOk,
    `[Defect 4] 1-set warmup uses "مجموعة واحدة" instead of "1 مجموعات"`,
  )
  await ctx2.close()

  // --- 3. Defect 5: Edit name and upload image on back-4, core-1, custom-arm-circles ---
  console.log('\n=== Checking Defect 5 (edits & images persist and render) ===')
  for (const id of ['back-4', 'core-1', 'custom-arm-circles']) {
    const { ctx: ctx5, page: page5 } = await createSeededContext({
      width: 360,
      height: 800,
    })
    await page5.goto(`${BASE}#/exercise/${encodeURIComponent(id)}`, {
      waitUntil: 'domcontentloaded',
    })
    await page5.waitForSelector('[data-testid="edit-exercise-btn"]', {
      timeout: 8000,
    })
    await page5.click('[data-testid="edit-exercise-btn"]')
    await page5.waitForSelector('#edit-name-ar', { timeout: 8000 })

    const newName = `اسم جديد للاختبار ${id}`
    await page5.fill('#edit-name-ar', newName)

    // Switch to Image/Media section tab
    const mediaTab = page5.locator('button', { hasText: 'الصورة' }).first()
    await mediaTab.click()
    await page5.waitForTimeout(100)

    // Choose "صورتي أو GIF"
    const customBtn = page5
      .locator('button, label', { hasText: 'صورتي أو GIF' })
      .first()
    await customBtn.click()
    await page5.waitForTimeout(100)

    // Upload PNG file via hidden file input
    const fileInput = page5
      .locator('input[type="file"][accept*="image"]')
      .first()
    await fileInput.setInputFiles({
      name: 'test.png',
      mimeType: 'image/png',
      buffer: PNG_DATA,
    })
    await page5.waitForTimeout(300)

    // Save
    await page5.locator('button', { hasText: 'حفظ التعديلات' }).first().click()
    await page5.waitForTimeout(400)

    // Verify before reload
    const beforeReload = await page5.evaluate(() => {
      const h1 = document.querySelector('.exercise-detail-page h1')
      const imgs = Array.from(
        document.querySelectorAll('.exercise-detail-page img'),
      ).map((i) => i.getAttribute('src') || '')
      return {
        title: h1?.textContent?.trim() || '',
        hasDataImg: imgs.some((s) => s.startsWith('data:image')),
        imgCount: imgs.length,
      }
    })

    // Reload and verify persistence
    await page5.reload({ waitUntil: 'domcontentloaded' })
    await page5.waitForSelector('.exercise-detail-page h1', { timeout: 8000 })
    await page5.waitForTimeout(400)
    const afterReload = await page5.evaluate(() => {
      const h1 = document.querySelector('.exercise-detail-page h1')
      const imgs = Array.from(
        document.querySelectorAll('.exercise-detail-page img'),
      ).map((i) => i.getAttribute('src') || '')
      return {
        title: h1?.textContent?.trim() || '',
        hasDataImg: imgs.some((s) => s.startsWith('data:image')),
        imgCount: imgs.length,
      }
    })

    // Check training day row (#/training/day/0)
    await page5.goto(`${BASE}#/training/day/0`, {
      waitUntil: 'domcontentloaded',
    })
    await page5.waitForTimeout(400)
    const dayHasNewName = await page5.evaluate(
      (n) => document.body.textContent?.includes(n) || false,
      newName,
    )

    report.defect5[id] = { beforeReload, afterReload, dayHasNewName }
    check(
      beforeReload.title === newName && beforeReload.hasDataImg,
      `[Defect 5] ${id} before reload: title="${beforeReload.title}", hasDataImg=${beforeReload.hasDataImg}`,
    )
    check(
      afterReload.title === newName && afterReload.hasDataImg,
      `[Defect 5] ${id} after reload: title="${afterReload.title}", hasDataImg=${afterReload.hasDataImg}`,
    )
    check(dayHasNewName, `[Defect 5] ${id} day row shows new name`)
    await ctx5.close()
  }

  // --- 4. Defect 6: Edit only name does NOT overwrite measurementType ---
  console.log('\n=== Checking Defect 6 (edit sheet dirty tracking) ===')
  for (const [id, expectedOrigType] of [
    ['custom-arm-circles', 'reps'],
    ['custom-single-leg-balance', 'duration'],
  ]) {
    const { ctx: ctx6, page: page6 } = await createSeededContext({
      width: 360,
      height: 800,
    })
    await page6.goto(`${BASE}#/exercise/${encodeURIComponent(id)}`, {
      waitUntil: 'domcontentloaded',
    })
    await page6.waitForSelector('[data-testid="edit-exercise-btn"]', {
      timeout: 8000,
    })
    await page6.click('[data-testid="edit-exercise-btn"]')
    await page6.waitForSelector('#edit-name-ar', { timeout: 8000 })
    await page6.fill('#edit-name-ar', `تعديل الاسم فقط ${id}`)
    await page6.locator('button', { hasText: 'حفظ التعديلات' }).first().click()
    await page6.waitForTimeout(300)

    const saved = await page6.evaluate((exId) => {
      const raw = localStorage.getItem('maganis:exercise_overrides')
      if (!raw) return null
      return JSON.parse(raw)[exId] || null
    }, id)

    const ok =
      saved !== null &&
      (saved.measurementType === undefined ||
        saved.measurementType === expectedOrigType)
    report.defect6[id] = saved
    check(
      ok,
      `[Defect 6] ${id} override measurementType=${JSON.stringify(saved?.measurementType)} (must be undefined or "${expectedOrigType}")`,
    )
    await ctx6.close()
  }

  const outPath = process.env.N13_REPORT_JSON
  if (outPath) {
    fs.writeFileSync(outPath, JSON.stringify(report, null, 2), 'utf8')
    console.log(`\nWrote JSON metrics to ${outPath}`)
  }

  console.log(`\n=== Summary: ${failures.length} failure(s) ===`)
  if (failures.length > 0) {
    process.exitCode = 1
  }
} finally {
  await browser.close()
  if (server) {
    server.httpServer.close()
  }
}
