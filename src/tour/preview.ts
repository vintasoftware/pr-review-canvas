// `tour preview`: a Chrome-family browser already on this machine takes a screenshot of every step
// of the tour as written, so a generator can look at a landmark instead of writing it blind.
import { execFile } from 'node:child_process'
import { accessSync, constants } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { sceneDocument } from '../../static/tour/frame.js'
import { findOnPath } from '../acpx/acpx.js'
import type { Host } from '../host/host.js'
import { checkTour, readTourContext, tourArtifactOf, TourInvalidError } from './build.js'
import { sceneKit, writeTourPage } from './page.js'
import { inlineIcons } from './scene.js'

export interface Viewport {
  width: number
  height: number
}

/**
 * A desktop window that gives a step its full width beside the list of steps, and is tall enough to
 * hold the title, the lead, and the picture under them.
 */
export const PREVIEW_VIEWPORT: Viewport = { width: 1280, height: 1400 }
/** A phone, where a scene must still read: the design promises phone parity. */
export const PHONE_VIEWPORT: Viewport = { width: 390, height: 1600 }
/** A picture alone, at the width the desktop page gives it, so a tall one is seen whole. */
export const FIGURE_VIEWPORT: Viewport = { width: 848, height: 1400 }
/**
 * A picture alone at the width a phone page gives it: a phone page is taller than any window, so
 * this is where the phone composition of a picture is seen whole.
 */
export const FIGURE_PHONE_VIEWPORT: Viewport = { width: 390, height: 2400 }

export interface PreviewDeps {
  env: NodeJS.ProcessEnv
  platform: NodeJS.Platform
  /** Loads `url` in the browser at the viewport, and writes what it shows to `file`. */
  screenshot(browser: string, url: string, file: string, viewport: Viewport): Promise<void>
}

/** Where each platform keeps the browsers tried, after `PR_REVIEW_BROWSER` and the PATH. */
function installedBrowsers(platform: NodeJS.Platform, env: NodeJS.ProcessEnv): string[] {
  if (platform === 'darwin') {
    return ['Google Chrome', 'Chromium', 'Microsoft Edge', 'Brave Browser'].map(
      app => `/Applications/${app}.app/Contents/MacOS/${app}`
    )
  }
  if (platform === 'win32') {
    const roots = [env['PROGRAMFILES'], env['PROGRAMFILES(X86)'], env['LOCALAPPDATA']].filter(
      (root): root is string => root !== undefined
    )
    return roots.flatMap(root => [
      path.win32.join(root, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.win32.join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    ])
  }
  return []
}

/** Names a Chrome-family browser goes by on a PATH. */
const BROWSER_NAMES = [
  'google-chrome',
  'google-chrome-stable',
  'chromium',
  'chromium-browser',
  'microsoft-edge',
  'microsoft-edge-stable',
  'brave-browser',
]

/** The browser to take screenshots with: `PR_REVIEW_BROWSER`, else the first one installed. */
export function findBrowser(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): string | null {
  const chosen = env['PR_REVIEW_BROWSER']
  if (chosen !== undefined && chosen !== '') {
    return chosen
  }
  for (const name of BROWSER_NAMES) {
    const found = findOnPath(name, env)
    if (found !== null) return found
  }
  for (const file of installedBrowsers(platform, env)) {
    try {
      accessSync(file, constants.X_OK)
      return file
    } catch {
      // Not installed there.
    }
  }
  return null
}

/** What to tell a generator when no browser is found. */
export const NO_BROWSER_HINT = 'install Chrome, Chromium, or Edge, or set PR_REVIEW_BROWSER to one'

export interface PreviewTourResult {
  status: 'previewed' | 'no-browser'
  headSha: string
  landmarks: number
  /**
   * Per landmark in tour order: the page on a desktop and on a phone, then each picture alone at
   * the width a desktop and a phone give it (the scene, then the micro-world). For the whole tour,
   * then each decision and each question on a desktop. Empty without a browser.
   */
  screenshots: string[]
  hint?: string
}

const PAGE_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
}

/** Serves the page's folder to this machine, as an artifact serves its own files, and nothing else. */
export async function servePage(dir: string): Promise<{ origin: string; close(): Promise<void> }> {
  const names = new Set(await readdir(dir))
  const server = createServer(async (request, response) => {
    const name = new URL(request.url ?? '/', 'http://localhost').pathname.slice(1) || 'index.html'
    const type = PAGE_TYPES[path.extname(name)]
    if (names.has(name) && type !== undefined) {
      response.writeHead(200, { 'content-type': type }).end(await readFile(path.join(dir, name)))
    } else {
      response.writeHead(404).end()
    }
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  return {
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () =>
      new Promise(resolve => {
        server.close(() => resolve())
        // A browser opens connections it may never use, and closing waits for those.
        server.closeAllConnections()
      }),
  }
}

export class LandmarkNotFound extends Error {}

/**
 * Screenshots the tour as written. Validation runs first, so an invalid tour throws its problems as
 * `tour build` would.
 */
export async function previewTour(
  host: Host,
  tourDir: string,
  deps: PreviewDeps,
  opts: { landmark?: string | undefined } = {}
): Promise<PreviewTourResult> {
  const context = await readTourContext(tourDir)
  const result = await checkTour(context)
  if (result.output === null) throw new TourInvalidError({ ok: false, errors: result.errors }, 0)
  // Each landmark keeps its place in the tour, so a retake of one is numbered as the whole run is.
  const landmarks = result.output.landmarks
    .map((landmark, i) => ({ landmark, n: String(i + 1).padStart(2, '0') }))
    .filter(({ landmark }) => opts.landmark === undefined || landmark.id === opts.landmark)
  if (opts.landmark !== undefined && landmarks.length === 0) {
    const ids = result.output.landmarks.map(l => l.id).join(', ')
    throw new LandmarkNotFound(`no landmark "${opts.landmark}" in this tour; available: ${ids}`)
  }
  const base = { headSha: context.headSha, landmarks: landmarks.length }
  const browser = findBrowser(deps.env, deps.platform)
  if (browser === null) return { ...base, status: 'no-browser', screenshots: [], hint: NO_BROWSER_HINT }
  const dir = path.join(tourDir, 'preview')
  // A whole run starts over; a retake of one landmark writes over that landmark's pictures.
  if (opts.landmark === undefined) await rm(dir, { recursive: true, force: true })
  await mkdir(dir, { recursive: true })
  const tour = tourArtifactOf(context, result.output, {
    generatedAt: context.preparedAt,
    generator: { agent: 'preview', harness: 'other', attempts: 0 },
  })
  const { pageDir } = await writeTourPage(host, tourDir, context, tour, {})
  const kit = await sceneKit()
  const server = await servePage(pageDir)
  const screenshots: string[] = []
  const shoot = async (name: string, url: string, viewport: Viewport) => {
    const file = path.join(dir, `${name}.png`)
    await deps.screenshot(browser, url, file, viewport)
    screenshots.push(file)
  }
  const step = (id: string, width = '') => `${server.origin}/?preview${width}#${id}`
  try {
    for (const { n, landmark } of landmarks) {
      const name = `${n}-${landmark.id}`
      await shoot(`${name}-desktop`, step(`landmark-${landmark.id}`), PREVIEW_VIEWPORT)
      await shoot(
        `${name}-phone`,
        step(`landmark-${landmark.id}`, `=${PHONE_VIEWPORT.width}`),
        PHONE_VIEWPORT
      )
      for (const kind of ['scene', 'micro'] as const) {
        const scene = landmark[kind]
        if (scene === undefined) continue
        const file = path.join(dir, `${name}-${kind}.html`)
        await writeFile(file, sceneDocument({ scene: inlineIcons(scene), theme: 'light', ...kit }))
        await shoot(`${name}-${kind}`, pathToFileURL(file).href, FIGURE_VIEWPORT)
        await shoot(`${name}-${kind}-phone`, pathToFileURL(file).href, FIGURE_PHONE_VIEWPORT)
      }
    }
    // The whole tour also shows each decision and question once, so their texts are seen too.
    if (opts.landmark === undefined) {
      for (const [i, d] of tour.decisions.entries()) {
        await shoot(`d${i + 1}-${d.key}`, step(`decision-${d.key}`), PREVIEW_VIEWPORT)
      }
      for (const [i, q] of tour.quiz.entries()) {
        await shoot(`q${i + 1}-${q.id}`, step(`question-${q.id}`), PREVIEW_VIEWPORT)
      }
    }
  } finally {
    await server.close()
  }
  return { ...base, status: 'previewed', screenshots }
}

const run = promisify(execFile)
const MIN_LAYOUT_WIDTH = 500

/**
 * One headless run of the browser per page, in a profile of its own that is removed after. Reduced
 * motion shows each scene at rest, the state that has to read on its own, and the virtual time
 * budget lets the frames load and size themselves before the picture is taken.
 */
export async function headlessScreenshot(
  browser: string,
  url: string,
  file: string,
  viewport: Viewport = PREVIEW_VIEWPORT
): Promise<void> {
  const profile = await mkdtemp(path.join(tmpdir(), 'pr-review-preview-'))
  try {
    let shown = url
    if (viewport.width < MIN_LAYOUT_WIDTH && url.startsWith('file:')) {
      // Below this width Chrome still lays the page out this wide and crops the picture. The tour's page
      // is told how wide to be; a picture alone is drawn in a frame of that width.
      const phone = path.join(profile, 'phone.html')
      const size = `width:${viewport.width}px;height:${viewport.height}px`
      await writeFile(
        phone,
        `<!doctype html><body style="margin:0"><iframe src="${url}" style="display:block;border:0;${size}"></iframe>`
      )
      shown = pathToFileURL(phone).href
    }
    await run(
      browser,
      [
        '--headless',
        '--disable-gpu',
        '--no-first-run',
        '--no-default-browser-check',
        '--hide-scrollbars',
        '--mute-audio',
        '--force-prefers-reduced-motion',
        // A scene's frame has no origin, so Chrome would draw it in a process of its own, which the
        // virtual time budget does not wait for: the shot then catches the frame before it sizes
        // itself. In one process, the frames load, report their heights, and paint within the budget.
        '--disable-site-isolation-trials',
        '--disable-features=IsolateOrigins,site-per-process',
        // A picture on its own is a file with no page around it to refuse it an address, and needs none.
        ...(url.startsWith('file:') ? ['--host-resolver-rules=MAP * ~NOTFOUND'] : []),
        `--user-data-dir=${profile}`,
        `--window-size=${viewport.width},${viewport.height}`,
        '--virtual-time-budget=10000',
        `--screenshot=${file}`,
        shown,
      ],
      { timeout: 60_000 }
    )
  } finally {
    await rm(profile, { recursive: true, force: true })
  }
}
