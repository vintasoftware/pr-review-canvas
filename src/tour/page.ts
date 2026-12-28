// The tour's page as files: the shell the package ships (static/tour), what the page takes from the
// canvas to color code, and tour.json, the tour itself. The pr-tour skill publishes the folder as an artifact, whose
// policy lets a page load its own files and nothing of this machine, so the page has no server
// behind it: its state lives in the artifact's database, under the rules declared here.
import { createHash } from 'node:crypto'
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { langForPath } from '../../static/js/lang.js'
import type { PrepareTarget } from '../contract/generation-context.js'
import type { TourArtifact, TourContext } from '../contract/tour.js'
import type { Host } from '../host/host.js'
import { STATIC_DIR } from '../paths.js'
import { prismModule } from '../server/prism-module.js'
import { inlineIcons } from './scene.js'

export const TOUR_STATIC_DIR = path.join(STATIC_DIR, 'tour')

/** The canvas's files that the page takes, so a tour colors code as the canvas does. */
const CANVAS_FILES = ['js/highlight.js', 'js/lang.js', 'styles/syntax.css']

/**
 * Prism with the grammars of the files a tour shows code of, and no more: the page stays small. So a
 * fenced block in Markdown is colored only when the tour also shows a file of its language.
 */
function tourPrism({ landmarks }: TourArtifact): string {
  const chunks = landmarks.flatMap(l => [...l.code, ...l.literate])
  const langs = chunks.flatMap(c => (typeof c === 'object' && 'path' in c ? (langForPath(c.path) ?? []) : []))
  return prismModule([...new Set(langs)].sort())
}

/** What every scene is drawn with: the kit's styles and the runtime. */
export async function sceneKit(): Promise<{ kit: string; runtime: string }> {
  const [kit, runtime] = await Promise.all(
    ['scene.css', 'scene-runtime.js'].map(name => readFile(path.join(TOUR_STATIC_DIR, name), 'utf8'))
  )
  return { kit: kit as string, runtime: runtime as string }
}

export interface PageFile {
  /** The path the artifact serves the file at. */
  as: string
  path: string
  /** False when the artifact already serves this very file, so publishing it again adds nothing. */
  changed: boolean
}

export interface PageBuild {
  title: string
  pageDir: string
  files: PageFile[]
  /** What the page asks of the artifact; the skill declares it whole. */
  capabilities: Record<string, unknown>
}

/** What the page is told about a tour beside the tour itself. */
export interface TourPageData {
  tour: TourArtifact
  /** What `/pr-tour` takes for this review: its number, `branch`, or `uncommitted`. */
  key: string
  options: {
    finalQuiz: TourContext['options']['finalQuiz']
    grill: boolean
    dictation: boolean
    ownChange: boolean
  }
  /** Where a file of the head opens on the forge, up to the path; null for work with no pull request. */
  blobBase: string | null
  /** Where the pull request's canvas opens; null for a tour that links none. */
  canvas: string | null
}

/**
 * Who may touch what in the artifact's database. Only the owner writes, but for two places: a
 * reader's own `data/users/<id>` part, which nobody else reads, the owner included, and their
 * sign-off in `record/<id>`, which everybody reads and nobody else can write.
 */
export const TOUR_DB_RULES = [
  { path: '', read: 'view', write: 'owner' },
  { path: 'data/users/{self}', write: 'interact' },
  { path: 'record', read: 'view', write: 'self' },
  { path: 'record/{self}', read: 'view', write: 'interact' },
]

export function tourCapabilities(dictation: boolean): Record<string, unknown> {
  return {
    db: { rules: TOUR_DB_RULES },
    user: { scopes: ['profile'] },
    comments: {},
    ...(dictation ? { dictation: {} } : {}),
  }
}

function tourTitle({ nounShort }: Host, { pr }: TourArtifact): string {
  return `Tour of ${pr.number === null ? pr.headRef : `${nounShort} ${pr.number}`}`
}

function escapeHtml(text: string): string {
  return text.replace(
    /[&<>"]/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string
  )
}

/** What `/pr-tour` takes to come back to this change. */
function flagsOf(target: PrepareTarget): string {
  if (target.kind === 'pr') return String(target.number)
  return target.kind === 'local' ? target.source : `--base ${target.base} --head ${target.head}`
}

export function tourPageData(
  host: Host,
  context: TourContext,
  tour: TourArtifact,
  canvas: string | null
): TourPageData {
  const { finalQuiz, grill, dictation, ownChange } = context.options
  const { owner, name } = tour.repo
  const blob = host.kind === 'gitlab' ? '-/blob' : 'blob'
  return {
    tour: {
      ...tour,
      landmarks: tour.landmarks.map(l => ({
        ...l,
        ...(l.scene === undefined ? {} : { scene: inlineIcons(l.scene) }),
        ...(l.micro === undefined ? {} : { micro: inlineIcons(l.micro) }),
      })),
    },
    key: flagsOf(context.target),
    options: { finalQuiz, grill, dictation, ownChange },
    blobBase: tour.pr.number === null ? null : `${host.webBase}/${owner}/${name}/${blob}/${tour.headSha}/`,
    canvas,
  }
}

/** Writes the page's folder, `<tourDir>/page`, afresh; `published` is what the artifact serves now. */
export async function writeTourPage(
  host: Host,
  tourDir: string,
  context: TourContext,
  tour: TourArtifact,
  published: Readonly<Record<string, string>>,
  canvas: string | null = null
): Promise<PageBuild> {
  const pageDir = path.join(tourDir, 'page')
  await rm(pageDir, { recursive: true, force: true })
  await mkdir(pageDir, { recursive: true })
  await cp(TOUR_STATIC_DIR, pageDir, { recursive: true, filter: file => !/\.test\.js$/.test(file) })
  // The page is one flat folder: index.html's import map finds these beside the tour's own.
  await Promise.all(
    CANVAS_FILES.map(file => cp(path.join(STATIC_DIR, file), path.join(pageDir, path.basename(file))))
  )
  await writeFile(path.join(pageDir, 'prism.js'), tourPrism(tour))
  const index = path.join(pageDir, 'index.html')
  const title = tourTitle(host, tour)
  // A function, so a `$&` in a branch name is text and not a replacement pattern.
  await writeFile(
    index,
    (await readFile(index, 'utf8')).replaceAll('{{TITLE}}', () => escapeHtml(title))
  )
  await writeFile(path.join(pageDir, 'tour.json'), JSON.stringify(tourPageData(host, context, tour, canvas)))
  const hashes = await pageHashes(pageDir)
  return {
    title,
    pageDir,
    files: Object.entries(hashes).map(([as, hash]) => ({
      as,
      path: path.join(pageDir, as),
      changed: published[as] !== hash,
    })),
    capabilities: tourCapabilities(context.options.dictation),
  }
}

/** Each file of the page by its served path, with its sha256. */
export async function pageHashes(pageDir: string): Promise<Record<string, string>> {
  const names = (await readdir(pageDir)).sort()
  return Object.fromEntries(
    await Promise.all(
      names.map(async name => {
        const bytes = await readFile(path.join(pageDir, name))
        return [name, createHash('sha256').update(bytes).digest('hex')] as const
      })
    )
  )
}
