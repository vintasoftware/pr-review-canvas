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
import type { TourValidationError } from '../contract/tour.js'
import type { Host } from '../host/host.js'
import { attachScenes, checkTour, readTourContext, tourArtifactOf, TourInvalidError } from './build.js'
import { sceneKit, writeTourPage } from './page.js'
import { inlineIcons } from './scene.js'
import { sceneProblems } from './validate-scene.js'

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
  // Read up front, so a file that cannot be read rejects here and not inside a request.
  const files = new Map<string, { type: string; body: Buffer }>()
  for (const name of await readdir(dir)) {
    const type = PAGE_TYPES[path.extname(name)]
    if (type !== undefined) files.set(name, { type, body: await readFile(path.join(dir, name)) })
  }
  const server = createServer((request, response) => {
    const name = new URL(request.url ?? '/', 'http://localhost').pathname.slice(1) || 'index.html'
    const file = files.get(name)
    if (file === undefined) {
      response.writeHead(404).end()
    } else {
      response.writeHead(200, { 'content-type': file.type }).end(file.body)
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

/** Shoots into `dir`, and lists the files. */
function shooter(deps: PreviewDeps, browser: string, dir: string) {
  const screenshots: string[] = []
  const shoot = async (name: string, url: string, viewport: Viewport) => {
    const file = path.join(dir, `${name}.png`)
    await deps.screenshot(browser, url, file, viewport)
    screenshots.push(file)
  }
  /** A picture alone, at the width a desktop and a phone give it. */
  const shootPicture = async (name: string, scene: string) => {
    const file = path.join(dir, `${name}.html`)
    const html = sceneDocument({ scene: inlineIcons(scene), theme: 'light', ...(await sceneKit()) })
    await writeFile(file, html)
    await shoot(name, pathToFileURL(file).href, FIGURE_VIEWPORT)
    await shoot(`${name}-phone`, pathToFileURL(file).href, FIGURE_PHONE_VIEWPORT)
  }
  return { screenshots, shoot, shootPicture }
}

/**
 * Screenshots one landmark's scene and micro-world alone, from the files written so far, so a picture
 * can be looked at while the rest of the tour is not there yet.
 */
export async function previewPicture(
  tourDir: string,
  id: string,
  deps: PreviewDeps
): Promise<Pick<PreviewTourResult, 'status' | 'screenshots' | 'hint'>> {
  const { scenesDir } = await readTourContext(tourDir)
  const landmark: { id: string; scene?: string; micro?: string } = { id }
  await attachScenes({ landmarks: [landmark] }, scenesDir)
  const pictures: Array<{ name: string; html: string }> = []
  const errors: TourValidationError[] = []
  for (const kind of ['scene', 'micro'] as const) {
    const html = landmark[kind]
    if (html === undefined) continue
    pictures.push({ name: `${id}-${kind}`, html })
    const where = `${id}.${kind}.html`
    for (const problem of sceneProblems(html, { interactive: kind === 'micro' })) {
      errors.push({ code: 'SCENE_INVALID', where, message: `${where}: ${problem}` })
    }
  }
  if (pictures.length === 0) {
    throw new LandmarkNotFound(
      `no picture for "${id}": write <id>.scene.html or <id>.micro.html in ${scenesDir}, with an id of lowercase letters, digits, and dashes`
    )
  }
  if (errors.length > 0) throw new TourInvalidError({ ok: false, errors }, 0)
  const browser = findBrowser(deps.env, deps.platform)
  if (browser === null) return { status: 'no-browser', screenshots: [], hint: NO_BROWSER_HINT }
  const dir = path.join(tourDir, 'preview')
  await mkdir(dir, { recursive: true })
  const { screenshots, shootPicture } = shooter(deps, browser, dir)
  for (const { name, html } of pictures) await shootPicture(name, html)
  return { status: 'previewed', screenshots }
}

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
  const server = await servePage(pageDir)
  const { screenshots, shoot, shootPicture } = shooter(deps, browser, dir)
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
        if (scene !== undefined) await shootPicture(`${name}-${kind}`, scene)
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

/**
 * One headless run of the browser per page, in a profile of its own that is removed after. Reduced
 * motion shows each scene at rest, the state that has to read on its own, and the virtual time
 * budget lets the frames load and size themselves before the picture is taken. A picture alone, which is
 * a file, takes a run more, to read its height, so that its screenshot has no blank end.
 */
export async function headlessScreenshot(
  browser: string,
  url: string,
  file: string,
  viewport: Viewport = PREVIEW_VIEWPORT
): Promise<void> {
  const profile = await mkdtemp(path.join(tmpdir(), 'pr-review-preview-'))
  const alone = url.startsWith('file:')
  const load = (shown: string, { width, height }: Viewport, output: string) =>
    run(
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
        ...(alone ? ['--host-resolver-rules=MAP * ~NOTFOUND'] : []),
        `--user-data-dir=${profile}`,
        `--window-size=${width},${height}`,
        '--virtual-time-budget=10000',
        output,
        shown,
      ],
      { timeout: 60_000 }
    )
  try {
    if (!alone) {
      await load(url, viewport, `--screenshot=${file}`)
      return
    }
    // The picture is drawn in a frame, as on the tour's page: the frame hears the height, and it can be
    // as narrow as a phone, where Chrome lays a page out wider and cuts the screenshot.
    const page = path.join(profile, 'picture.html')
    const loadFramed = async (size: Viewport, output: string) => {
      const style = `display:block;border:0;width:${size.width}px;height:${size.height}px`
      await writeFile(
        page,
        `<!doctype html><body style="margin:0"><iframe src="${url}" style="${style}"></iframe>
<script>addEventListener('message', e => { if (e.data.scene === 'size') document.body.dataset.height = e.data.height })</script>`
      )
      return load(pathToFileURL(page).href, size, output)
    }
    const { stdout } = await loadFramed(viewport, '--dump-dom')
    const height = Number(/ data-height="(\d+)"/.exec(stdout)?.[1] ?? viewport.height)
    await loadFramed({ width: viewport.width, height }, `--screenshot=${file}`)
  } finally {
    await rm(profile, { recursive: true, force: true })
  }
}
