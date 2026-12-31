// The tour's page as an artifact serves it, for the browser specs: its own files over HTTP, and the
// stand-in for claude.ai's runtime. `Session` is the other end: what a Claude Code session reads and
// writes in the artifact's database.
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, type Page, test as base } from '@playwright/test'
import { TourArtifactSchema, type TourArtifact, type TourContext } from '../src/contract/tour.js'
import { GITHUB_HOST } from '../src/host/host.js'
import { installRuntime, READER, type RuntimeOptions, type Store } from '../src/testing/artifact-runtime.js'
import { TOUR_DB_RULES, writeTourPage } from '../src/tour/page.js'
import { servePage } from '../src/tour/preview.js'
import { sideways } from './fixtures.js'

/** The session's side: it reads the database and writes to it, as the artifact tools let it. */
export class Session {
  private readonly page: Page

  constructor(page: Page) {
    this.page = page
  }

  read(docPath: string): Promise<Record<string, unknown> | undefined> {
    return this.page.evaluate(p => window.artifactStore.docs.get(p), docPath)
  }

  mine(name: string): Promise<Record<string, unknown> | undefined> {
    return this.read(`data/users/${READER}/${name}`)
  }

  write(docPath: string, data: object): Promise<void> {
    return this.page.evaluate(([p, d]) => window.artifactStore.write(p, d), [docPath, data] as const)
  }

  comments(): Promise<Store['comments']> {
    return this.page.evaluate(() => window.artifactStore.comments)
  }

  watch(state: 'watching' | 'away' = 'watching'): Promise<void> {
    return this.write(`data/users/${READER}/watch`, {
      state,
      at: new Date().toISOString(),
      every: 5,
      wakes: true,
    })
  }

  waiting(): Promise<Array<Record<string, unknown>>> {
    return this.page.evaluate(() =>
      [...window.artifactStore.docs.entries()]
        .filter(
          ([p, d]) => p.includes('/talk/m/') && (d['status'] === 'waiting' || d['status'] === 'reading')
        )
        .map(([p, d]) => ({ ...d, id: p.split('/').at(-1) }))
    )
  }

  /** Takes the newest waiting message, as the skill says to before acting on it. */
  async take(): Promise<void> {
    const { id, ...message } = (await this.waiting()).at(-1) ?? {}
    await this.write(`data/users/${READER}/talk/m/${String(id)}`, { ...message, status: 'reading' })
  }

  /** Answers the newest waiting message as the skill says to: the answer, then the question done. */
  async answer(text: string, change?: object): Promise<void> {
    const asked = (await this.waiting()).at(-1)
    if (asked === undefined) throw new Error('nothing is waiting for an answer')
    const { id, ...message } = asked
    const talk = `data/users/${READER}/talk/m`
    await this.write(`${talk}/answer-${String(id)}`, {
      place: message['place'],
      role: 'claude',
      kind: 'answer',
      text,
      at: new Date().toISOString(),
      replyTo: id,
      ...(change === undefined ? {} : { change }),
    })
    await this.write(`${talk}/${String(id)}`, { ...message, status: 'done' })
  }
}

/** The tour of this project's own PR 67, as it was generated. */
export async function fixtureTour(): Promise<TourArtifact> {
  const file = path.join(import.meta.dirname, '..', '__fixtures__', 'tour-67', 'tour.json')
  return TourArtifactSchema.parse(JSON.parse(await readFile(file, 'utf8')))
}

export type OpenTour = (
  opts?: Partial<RuntimeOptions> & {
    hash?: string
    options?: Partial<TourContext['options']>
    tour?: Partial<TourArtifact>
  }
) => Promise<Session>

export const test = base.extend<{ openTour: OpenTour }>({
  openTour: async ({ page }, use) => {
    const dir = await mkdtemp(path.join(tmpdir(), 'tour-page-'))
    const closers: Array<() => Promise<void>> = []
    await use(async ({ hash = '', options, tour: over, ...runtime } = {}) => {
      const tour = { ...(await fixtureTour()), ...over }
      const context = {
        target: { kind: 'pr', number: 67 },
        options: {
          finalQuiz: 'on',
          grill: true,
          dictation: false,
          ownChange: true,
          microWorld: true,
          tryIt: true,
          ...options,
        },
      } as unknown as TourContext
      const { pageDir } = await writeTourPage(GITHUB_HOST, dir, context, tour, {})
      const server = await servePage(pageDir)
      closers.push(server.close)
      if (runtime.runtime !== false) {
        await page.addInitScript(installRuntime, {
          runtime: true,
          rules: TOUR_DB_RULES,
          isOwner: true,
          canSend: 'available',
          docs: {},
          readOnly: false,
          slowMs: 0,
          ...runtime,
          uid: READER,
        })
      }
      await page.goto(`${server.origin}/${hash}`)
      await page.locator('#nav button').first().waitFor()
      return new Session(page)
    })
    const wider = await sideways(page)
    await page.close()
    for (const close of closers) await close()
    await rm(dir, { recursive: true, force: true })
    expect(wider, 'the page is wider than its window').toBe(0)
  },
})
export { expect } from '@playwright/test'
export { READER }
