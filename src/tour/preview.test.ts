// @vitest-environment node
import { once } from 'node:events'
import { chmod, readdir, readFile, writeFile } from 'node:fs/promises'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { deflateSync } from 'node:zlib'
import { ghFor42, gitForLocal } from '../testing/synthetic.js'
import { syntheticTourModel, writeTourFiles } from '../testing/synthetic-tour.js'
import { makeTempDir, makeTestContext, type TestContext } from '../testing/fakes.js'
import { prepareTour } from './prepare.js'
import {
  findBrowser,
  headlessScreenshot,
  LandmarkNotFound,
  PHONE_VIEWPORT,
  previewPicture,
  previewTour,
  servePage,
} from './preview.js'
import { TourInvalidError } from './build.js'

let t: TestContext | undefined
afterEach(() => t?.cleanup())

/** An executable file named `name` in `dir`, running `body` as a shell script. */
async function executable(dir: string, name: string, body = 'exit 0'): Promise<string> {
  const file = path.join(dir, name)
  await writeFile(file, `#!/bin/sh\n${body}\n`, 'utf8')
  await chmod(file, 0o755)
  return file
}

describe('findBrowser', () => {
  it('takes PR_REVIEW_BROWSER first, then the first Chrome-family name on the PATH', async () => {
    const dir = await makeTempDir()
    const chromium = await executable(dir, 'chromium')
    expect(findBrowser({ PATH: dir, PR_REVIEW_BROWSER: '/opt/chrome' }, 'linux')).toBe('/opt/chrome')
    expect(findBrowser({ PATH: dir }, 'linux')).toBe(chromium)
    expect(findBrowser({ PATH: dir, PR_REVIEW_BROWSER: '' }, 'linux')).toBe(chromium)
    const chrome = await executable(dir, 'google-chrome')
    expect(findBrowser({ PATH: dir }, 'linux')).toBe(chrome)
  })

  it('looks where macOS and Windows install browsers, and finds none on a bare machine', () => {
    for (const platform of ['linux', 'darwin', 'win32'] as const) {
      expect(
        findBrowser({ PATH: '', PROGRAMFILES: '/nowhere', LOCALAPPDATA: '/nowhere' }, platform)
      ).toBeNull()
    }
  })
})

describe('headlessScreenshot', () => {
  /** A stand-in browser: it records its arguments and writes the screenshot it is asked for. */
  async function fakeBrowser(dir: string, log: string): Promise<string> {
    return executable(
      dir,
      'browser',
      `printf '%s\\n' "$@" > '${log}'
for arg in "$@"; do case "$arg" in --screenshot=*) printf png > "\${arg#--screenshot=}";; esac; done`
    )
  }
  const profiles = async () => (await readdir(tmpdir())).filter(name => name.startsWith('pr-review-preview-'))

  it('runs the browser headless at the desktop size, in a profile it removes after', async () => {
    const dir = await makeTempDir()
    const log = path.join(dir, 'args.txt')
    const browser = await fakeBrowser(dir, log)
    const before = await profiles()
    const file = path.join(dir, 'landmark.png')
    await headlessScreenshot(browser, 'http://127.0.0.1:9/tour/42?preview', file)
    expect(await readFile(file, 'utf8')).toBe('png')
    const args = (await readFile(log, 'utf8')).trim().split('\n')
    expect(args).toContain('--headless')
    expect(args).toContain('--force-prefers-reduced-motion')
    expect(args).toContain('--window-size=1280,1400')
    expect(args).toContain(`--screenshot=${file}`)
    expect(args.at(-1)).toBe('http://127.0.0.1:9/tour/42?preview')
    const profile = args.find(arg => arg.startsWith('--user-data-dir='))?.slice('--user-data-dir='.length)
    expect(profile).toMatch(/pr-review-preview-/)
    expect(await profiles()).toEqual(before)
  })

  /** A gray PNG, one pixel wide and 100 high. The crop reads no checksum. */
  function blankPng(): Buffer {
    const chunk = (type: string, data: Buffer) => {
      const out = Buffer.alloc(data.length + 12)
      out.writeUInt32BE(data.length)
      out.write(type, 4, 'latin1')
      out.set(data, 8)
      return out
    }
    const header = Buffer.from([0, 0, 0, 1, 0, 0, 0, 100, 8, 2, 0, 0, 0])
    const rows = Buffer.from(Array.from({ length: 100 }, () => [0, 246, 246, 246]).flat())
    return Buffer.concat([Buffer.alloc(8), chunk('IHDR', header), chunk('IDAT', deflateSync(rows))])
  }

  it('draws a phone in a frame of its width, which the browser gives no window, and cuts its blank end', async () => {
    const dir = await makeTempDir()
    const opened = path.join(dir, 'opened.html')
    const shot = path.join(dir, 'shot.png')
    await writeFile(shot, blankPng())
    const browser = await executable(
      dir,
      'browser',
      `for arg in "$@"; do case "$arg" in file://*) cp "\${arg#file://}" '${opened}';; --screenshot=*) cp '${shot}' "\${arg#--screenshot=}";; esac; done`
    )
    const file = path.join(dir, 'phone.png')
    await headlessScreenshot(browser, 'file:///picture.html', file, PHONE_VIEWPORT)
    expect((await readFile(file)).readUInt32BE(20)).toBe(12)
    expect(await readFile(opened, 'utf8')).toContain(
      '<iframe src="file:///picture.html" style="display:block;border:0;width:390px;height:1600px">'
    )
  })

  it('fails when the browser does, and still removes its profile', async () => {
    const dir = await makeTempDir()
    const browser = await executable(dir, 'browser', 'exit 3')
    const before = await profiles()
    await expect(
      headlessScreenshot(browser, 'http://127.0.0.1:9/', path.join(dir, 'x.png'))
    ).rejects.toThrow()
    expect(await profiles()).toEqual(before)
  })
})

describe('servePage', () => {
  it("serves the folder's own files to this machine, and nothing beside them", async () => {
    const dir = await makeTempDir()
    await writeFile(path.join(dir, 'index.html'), '<p>tour</p>')
    await writeFile(path.join(dir, 'notes.txt'), 'private')
    const server = await servePage(dir)
    // Opened and never used, as a browser does; closing the server must not wait for it.
    const spare = connect(Number(new URL(server.origin).port), '127.0.0.1')
    await once(spare, 'connect')
    try {
      expect(server.origin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/)
      const page = await fetch(`${server.origin}/?preview`)
      expect(page.headers.get('content-type')).toBe('text/html; charset=utf-8')
      expect(await page.text()).toBe('<p>tour</p>')
      for (const name of ['notes.txt', '..%2Fsecret.html', 'absent.html']) {
        expect((await fetch(`${server.origin}/${name}`)).status).toBe(404)
      }
    } finally {
      await server.close()
    }
  })
})

describe('previewTour', () => {
  async function preparedLocal() {
    t = await makeTestContext({ git: gitForLocal(), gh: ghFor42() })
    const prepared = await prepareTour(
      t.ctx,
      { kind: 'local', source: 'uncommitted' },
      { force: false, log: () => undefined }
    )
    const shots: Array<{ url: string; name: string; width: number }> = []
    const deps = {
      env: { PR_REVIEW_BROWSER: '/opt/chrome' },
      platform: 'linux' as const,
      screenshot: async (_browser: string, url: string, file: string, viewport: { width: number }) => {
        shots.push({ url, name: path.basename(file), width: viewport.width })
        // What the browser would load is there while it loads it.
        expect(url.startsWith('file:') || (await fetch(url)).ok).toBe(true)
      },
    }
    return { host: t.ctx.config.host, prepared, deps, shots }
  }

  it('shoots every landmark, its picture alone at both widths, and each decision and question', async () => {
    const { host, prepared, deps, shots } = await preparedLocal()
    const model = syntheticTourModel()
    const [world] = model.landmarks.splice(1, 1)
    model.landmarks.splice(1, 0, { ...world!, micro: '<div class="scene"><button>add</button> try it</div>' })
    await writeTourFiles(prepared.tourDir, prepared.scenesDir, model)
    await writeFile(path.join(prepared.scenesDir, 'world.micro.html'), model.landmarks[1]!.micro!)
    const result = await previewTour(host, prepared.tourDir, deps)
    expect(result).toMatchObject({ status: 'previewed', landmarks: 4 })
    expect(shots.slice(0, 10).map(s => s.name)).toEqual([
      '01-before-desktop.png',
      '01-before-phone.png',
      '01-before-scene.png',
      '01-before-scene-phone.png',
      '02-world-desktop.png',
      '02-world-phone.png',
      '02-world-scene.png',
      '02-world-scene-phone.png',
      '02-world-micro.png',
      '02-world-micro-phone.png',
    ])
    expect(shots.slice(0, 4).map(s => s.width)).toEqual([1280, 390, 848, 390])
    // The page is told the phone's width, which the browser gives no window.
    expect(shots[1]?.url).toMatch(/\/\?preview=390#landmark-before$/)
    expect(shots.slice(-2).map(s => s.name)).toEqual(['d1-sum-over-product.png', 'q1-q-run.png'])
    expect(shots.at(-2)?.url).toMatch(/\/\?preview#decision-sum-over-product$/)
    expect(result.screenshots).toHaveLength(shots.length)
    // A retake keeps the landmark's number and the other pictures.
    shots.length = 0
    await writeFile(path.join(prepared.tourDir, 'preview', 'kept.png'), 'png')
    await previewTour(host, prepared.tourDir, deps, { landmark: 'sum' })
    expect(shots.map(s => s.name)).toEqual([
      '03-sum-desktop.png',
      '03-sum-phone.png',
      '03-sum-scene.png',
      '03-sum-scene-phone.png',
    ])
    expect(await readdir(path.join(prepared.tourDir, 'preview'))).toContain('kept.png')
  })

  it('draws one picture alone while the rest of the tour is not written', async () => {
    const { prepared, deps, shots } = await preparedLocal()
    const write = (name: string, html: string) => writeFile(path.join(prepared.scenesDir, name), html)
    await write('world.scene.html', '<div class="scene" data-technique="screen">drawn first</div>')
    await write('world.micro.html', '<div class="scene"><button type="button">add</button> try it</div>')
    const result = await previewPicture(prepared.tourDir, 'world', deps)
    expect(shots.map(s => [s.name, s.width])).toEqual([
      ['world-scene.png', 848],
      ['world-scene-phone.png', 390],
      ['world-micro.png', 848],
      ['world-micro-phone.png', 390],
    ])
    const dir = path.join(prepared.tourDir, 'preview')
    expect(result).toEqual({ status: 'previewed', screenshots: shots.map(s => path.join(dir, s.name)) })
    expect(await readFile(path.join(dir, 'world-scene.html'), 'utf8')).toContain('drawn first')
    expect(await previewPicture(prepared.tourDir, 'world', { ...deps, env: { PATH: '' } })).toMatchObject({
      status: 'no-browser',
      screenshots: [],
    })

    // A picture the tour would refuse is refused here, and so is a landmark with none.
    shots.length = 0
    await write('sum.scene.html', '<div class="scene"><img src="x.png">a</div>')
    const invalid = await previewPicture(prepared.tourDir, 'sum', deps).catch((e: unknown) => e)
    expect(invalid).toBeInstanceOf(TourInvalidError)
    expect((invalid as TourInvalidError).report.errors[0]).toMatchObject({
      code: 'SCENE_INVALID',
      where: 'sum.scene.html',
    })
    await expect(previewPicture(prepared.tourDir, 'nope', deps)).rejects.toThrow(LandmarkNotFound)
    expect(shots).toEqual([])
  })

  it('says what to install when the machine has no browser', async () => {
    const { host, prepared, deps } = await preparedLocal()
    await writeTourFiles(prepared.tourDir, prepared.scenesDir)
    expect(await previewTour(host, prepared.tourDir, { ...deps, env: { PATH: '' } })).toMatchObject({
      status: 'no-browser',
      screenshots: [],
      hint: expect.stringContaining('PR_REVIEW_BROWSER'),
    })
  })

  it('refuses a model that is not JSON, naming the problem as build would', async () => {
    const { host, prepared, deps } = await preparedLocal()
    await writeFile(path.join(prepared.tourDir, 'tour-model.json'), '{ not json')
    const err = await previewTour(host, prepared.tourDir, deps).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(TourInvalidError)
  })

  it('refuses an unknown --landmark id and lists the tour landmarks', async () => {
    const { host, prepared, deps, shots } = await preparedLocal()
    await writeTourFiles(prepared.tourDir, prepared.scenesDir)
    const err = await previewTour(host, prepared.tourDir, deps, { landmark: 'overview' }).catch(
      (e: unknown) => e
    )
    expect(err).toBeInstanceOf(LandmarkNotFound)
    expect((err as Error).message).toContain('no landmark "overview"')
    expect((err as Error).message).toContain('before, world, sum')
    expect(shots).toEqual([])
  })
})
