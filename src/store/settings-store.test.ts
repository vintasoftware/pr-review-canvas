// @vitest-environment node
import { readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { stringify } from 'yaml'
import { ConfigError } from '../config.js'
import { DEFAULT_SETTINGS, type Settings, SettingsInputSchema } from '../contract/settings.js'
import { makeTempDir } from '../testing/fakes.js'
import { applySettings, createSettingsStore, parseSettings, SETTINGS_TEMPLATE } from './settings-store.js'

let dataDir: string
const INVALID = /^settings\.yml is invalid: /

/** The one setting a file names has a value this version does not take: it is skipped, with a warning. */
function expectSkipped(text: string): void {
  const key = text.slice(0, text.indexOf(':')) as keyof Settings
  const { settings, warnings } = parseSettings(text)
  expect(settings).toEqual(DEFAULT_SETTINGS)
  expect(warnings).toEqual([expect.stringContaining(`settings.yml: the value of "${key}" is skipped: `)])
}

beforeEach(async () => {
  dataDir = await makeTempDir('pr-review-settings-')
})

afterEach(async () => {
  await rm(dataDir, { recursive: true, force: true })
})

describe('createSettingsStore', () => {
  it('answers with the defaults before the file exists', async () => {
    const store = createSettingsStore(dataDir)
    expect(await store.read()).toEqual(DEFAULT_SETTINGS)
    expect(store.file).toBe(path.join(dataDir, 'settings.yml'))
  })

  it('writes the commented template on the first run, and only then', async () => {
    const store = createSettingsStore(dataDir)
    expect(await store.ensureFile()).toBe(true)
    expect(await readFile(store.file, 'utf8')).toBe(SETTINGS_TEMPLATE)
    expect(await store.ensureFile()).toBe(false)
    expect(await store.read()).toEqual(DEFAULT_SETTINGS)
  })

  it('keeps the comments of the file it writes back into', async () => {
    const store = createSettingsStore(dataDir)
    await store.ensureFile()
    const saved = await store.write({
      chatAgent: 'codex',
      chatModel: 'gpt-5.2',
      chatTimeoutSec: 900,
      maxTurns: 6,
    })
    expect(saved).toEqual({
      version: 1,
      skin: 'github',
      theme: 'auto',
      foldLevel: 'light',
      diffLayout: 'unified',
      layerView: 'all',
      readByPoints: false,
      pointColors: 'classic',
      startCollapsed: false,
      backgroundOpen: 'off',
      compactPoints: false,
      fullWidthText: false,
      hideInline: false,
      hideInlineKinds: ['points', 'comments', 'pending', 'annotations'],
      hiddenItemClick: 'reveal',
      toastCorner: 'top-right',
      chatAgent: 'codex',
      chatModel: 'gpt-5.2',
      chatTimeoutSec: 900,
      maxTurns: 6,
      chatThreadPerPlace: true,
      chatStartMinimized: false,
      checkoutEnabled: true,
      checkoutIdleDays: 7,
      checkoutSweepMinutes: 60,
      canvasComment: null,
      mentionCanvas: null,
    })
    const text = await readFile(store.file, 'utf8')
    expect(text).toContain('# Which agent answers in the AI Chat pane')
    expect(text).toContain('chatAgent: codex')
    expect(text).toContain('chatTimeoutSec: 900')
    expect(await store.read()).toEqual(saved)
  })

  it('changes only the fields the request names', async () => {
    const store = createSettingsStore(dataDir)
    await store.write({ chatAgent: 'codex' })
    expect(await store.write({ chatTimeoutSec: 120 })).toEqual({
      version: 1,
      skin: 'github',
      theme: 'auto',
      foldLevel: 'light',
      diffLayout: 'unified',
      layerView: 'all',
      readByPoints: false,
      pointColors: 'classic',
      startCollapsed: false,
      backgroundOpen: 'off',
      compactPoints: false,
      fullWidthText: false,
      hideInline: false,
      hideInlineKinds: ['points', 'comments', 'pending', 'annotations'],
      hiddenItemClick: 'reveal',
      toastCorner: 'top-right',
      chatAgent: 'codex',
      chatModel: null,
      chatTimeoutSec: 120,
      maxTurns: null,
      chatThreadPerPlace: true,
      chatStartMinimized: false,
      checkoutEnabled: true,
      checkoutIdleDays: 7,
      checkoutSweepMinutes: 60,
      canvasComment: null,
      mentionCanvas: null,
    })
  })

  it('saves whether an ask opens its place’s thread, and explains the key in a file that lacks it', async () => {
    const store = createSettingsStore(dataDir)
    // A file written before the key existed.
    await writeFile(store.file, 'version: 1\nchatAgent: claude\n', 'utf8')
    expect((await store.read()).chatThreadPerPlace).toBe(true)
    expect((await store.write({ chatThreadPerPlace: false })).chatThreadPerPlace).toBe(false)
    const text = await readFile(store.file, 'utf8')
    expect(text).toContain('# Whether ask opens the thread of the place it was asked from')
    expect(text).toContain('chatThreadPerPlace: false')
    expect((await store.read()).chatThreadPerPlace).toBe(false)
  })

  it('saves the reading level a review opens at, next to its comment', async () => {
    const store = createSettingsStore(dataDir)
    await store.ensureFile()
    expect(SETTINGS_TEMPLATE).toContain('foldLevel: light')
    expect((await store.write({ foldLevel: 'moderate' })).foldLevel).toBe('moderate')
    const text = await readFile(store.file, 'utf8')
    expect(text).toContain('# How much code a review hides when it opens')
    expect(text).toContain('foldLevel: moderate')
    expect((await store.read()).foldLevel).toBe('moderate')
  })

  it('stops on a file that is not YAML, and leaves it for the reader to fix', async () => {
    const store = createSettingsStore(dataDir)
    await writeFile(store.file, 'chatAgent: [unclosed\n', 'utf8')
    await expect(store.read()).rejects.toThrow(/^settings\.yml is not valid YAML: /)
    await expect(store.write({ chatAgent: 'codex' })).rejects.toThrow(ConfigError)
    expect(await readFile(store.file, 'utf8')).toBe('chatAgent: [unclosed\n')
  })
})

describe('parseSettings', () => {
  it('fills the fields a partial file leaves out', () => {
    expect(parseSettings('chatAgent: codex\n').settings).toEqual({ ...DEFAULT_SETTINGS, chatAgent: 'codex' })
  })

  it('skips a value that does not fit, and stops on a file that is not a mapping', () => {
    expectSkipped('chatAgent: gemini\n')
    expectSkipped('chatTimeoutSec: 5\n')
    expectSkipped('foldLevel: everything\n')
    expectSkipped('backgroundOpen: sometimes\n')
    expect(() => parseSettings('- a\n- b\n')).toThrow(INVALID)
    expect(() => parseSettings('just a string')).toThrow(
      expect.objectContaining({ hint: 'fix the file, then try again' })
    )
    expect(parseSettings('').settings).toEqual(DEFAULT_SETTINGS)
  })
})

// Versions with different settings share this file, and each writes it. 0.12.1 refused a key that a
// development build had saved, and every page of the project failed.
describe('a file another version wrote', () => {
  const OURS = {
    ...DEFAULT_SETTINGS,
    theme: 'dark',
    chatAgent: 'codex',
    canvasComment: true,
    mentionCanvas: true,
  }

  it.each(Object.keys(DEFAULT_SETTINGS) as Array<keyof Settings>)(
    'opens with a value of %s that this version does not know, and keeps every other setting',
    key => {
      const { settings, warnings } = parseSettings(stringify({ ...OURS, [key]: { from: 'elsewhere' } }))
      const off = key === 'canvasComment' || key === 'mentionCanvas'
      expect(settings).toEqual({ ...OURS, [key]: off ? false : DEFAULT_SETTINGS[key] })
      expect(warnings[0]).toContain(`"${key}" is skipped`)
    }
  )

  it('opens with a setting this version does not have', () => {
    expect(parseSettings('theme: dark\ntourComment: null\n')).toEqual({
      settings: { ...DEFAULT_SETTINGS, theme: 'dark' },
      warnings: ['settings.yml: this version has no setting "tourComment", so it is skipped'],
    })
    // Names every object has are no settings either.
    expect(parseSettings('constructor: null\n').settings).toEqual(DEFAULT_SETTINGS)
  })

  it.each(['canvasComent: false', 'canvasComment: no', 'sharing: { canvasComment: false }'])(
    'shares nothing while "%s" may have been meant to turn sharing off',
    line => {
      const { settings, warnings } = parseSettings(`${line}\n`)
      expect(settings).toEqual({ ...DEFAULT_SETTINGS, canvasComment: false, mentionCanvas: false })
      expect(warnings.at(-1)).toBe(
        `settings.yml: in case "${line.split(':')[0]}" was meant to turn sharing off, it is off for canvasComment and mentionCanvas; fix or remove it`
      )
    }
  )

  it('leaves the sharing that the file does set', () => {
    const both = parseSettings('canvasComment: true\nmentionCanvas: true\nlater: false\n')
    expect(both.settings).toEqual({ ...DEFAULT_SETTINGS, canvasComment: true, mentionCanvas: true })
    expect(both.warnings).toHaveLength(1)
    const one = parseSettings('canvasComment: true\nlater: false\n')
    expect(one.settings).toEqual({ ...DEFAULT_SETTINGS, canvasComment: true, mentionCanvas: false })
    expect(one.warnings.at(-1)).toContain('it is off for mentionCanvas; fix or remove it')
  })

  it('keeps what it skipped, and adds nothing but the change, when it saves', () => {
    const file = '# mine\nversion: 1\ntheme: auto\ntoastCorner: middle\nlater: false\n'
    // The dialog sends every field it shows, changed or not.
    const { canvasComment: _, mentionCanvas: __, version: ___, ...shown } = parseSettings(file).settings
    const { text, settings } = applySettings(file, { ...shown, theme: 'dark' })
    expect(text).toBe(file.replace('auto', 'dark'))
    expect(settings.theme).toBe('dark')
  })
})

describe('the chat keys of an older file', () => {
  const LEGACY = `# Which agent answers in the AI Chat pane: claude or codex.
agent: codex

# Model id for that agent, or null for the agent's own default.
model: gpt-5.2
chatTimeoutSec: 300
`

  it('reads agent and model as the chat agent and chat model, with a warning to rename them', async () => {
    const store = createSettingsStore(dataDir)
    await writeFile(store.file, LEGACY, 'utf8')
    expect((await store.load()).warnings).toEqual([
      'settings.yml: "agent" is now "chatAgent"; rename it, or save the settings once',
      'settings.yml: "model" is now "chatModel"; rename it, or save the settings once',
    ])
    await store.write({})
    expect((await store.load()).warnings).toEqual([])
    expect(parseSettings(LEGACY).settings).toEqual({
      ...DEFAULT_SETTINGS,
      chatAgent: 'codex',
      chatModel: 'gpt-5.2',
      chatTimeoutSec: 300,
    })
  })

  it('renames them in place on a save, and a second save keeps the new names', async () => {
    const store = createSettingsStore(dataDir)
    await writeFile(store.file, LEGACY, 'utf8')
    await store.write({ foldLevel: 'moderate' })
    const first = await readFile(store.file, 'utf8')
    expect(first).not.toMatch(/^(agent|model):/m)
    expect(first).not.toContain('# Model id for that agent')
    expect(first).toContain('Canvas generation does not read')
    // The renamed keys stay where they were, ahead of the key that followed them.
    expect(first.indexOf('chatModel: gpt-5.2')).toBeLessThan(first.indexOf('chatTimeoutSec: 300'))
    expect(await store.write({ chatModel: 'gpt-6-sol' })).toEqual({
      ...DEFAULT_SETTINGS,
      foldLevel: 'moderate',
      chatAgent: 'codex',
      chatModel: 'gpt-6-sol',
      chatTimeoutSec: 300,
    })
    const second = await readFile(store.file, 'utf8')
    expect(second.match(/^chatModel:/gm)).toHaveLength(1)
    expect(second).toContain('chatModel: gpt-6-sol')
    expect(second).not.toMatch(/^(agent|model):/m)
  })

  it('keeps the new spelling when a file has both, and drops the old one', () => {
    expect(parseSettings('agent: codex\nchatAgent: claude\n').settings.chatAgent).toBe('claude')
    const { text } = applySettings('agent: codex\nchatAgent: claude\n', {})
    expect(text).not.toMatch(/^agent:/m)
    expect(text).toContain('chatAgent: claude')
  })
})

describe('applySettings', () => {
  it('leaves an empty model as null rather than an empty string', () => {
    expect(applySettings(SETTINGS_TEMPLATE, { chatModel: '' }).settings.chatModel).toBeNull()
  })

  it('starts an empty file from the template, and refuses text that does not parse', () => {
    const { text, settings } = applySettings('', { chatAgent: 'codex' })
    expect(settings.chatAgent).toBe('codex')
    expect(text).toContain('# Personal pr-review settings')
    expect(() => applySettings('a: [1,\n', { chatAgent: 'codex' })).toThrow(/not valid YAML/)
  })

  it('keeps the sharing overrides a user wrote by hand across a save', () => {
    const { text, settings } = applySettings(
      `${SETTINGS_TEMPLATE}`.replace('canvasComment: null', 'canvasComment: false'),
      {
        chatAgent: 'codex',
      }
    )
    expect(settings.canvasComment).toBe(false)
    expect(text).toContain('canvasComment: false')
    expect(text).toContain('# Whether publish posts the canvas')
  })

  it('saves the layer view under its comment, and skips one it does not know', () => {
    const { text, settings } = applySettings(SETTINGS_TEMPLATE, { layerView: 'one' })
    expect(settings.layerView).toBe('one')
    expect(text).toContain('# How a review shows its layers')
    expect(text).toContain('layerView: one')
    expectSkipped('layerView: some\n')
  })

  it('reads the layers alone unless the file turns reading by points on, and saves the choice under its comment', () => {
    expect(parseSettings('layerView: one\n').settings.readByPoints).toBe(false)
    const { text, settings } = applySettings(SETTINGS_TEMPLATE, { readByPoints: true })
    expect(settings.readByPoints).toBe(true)
    expect(text).toContain('# Whether a review opens on its attention points')
    expect(text).toContain('readByPoints: true')
    expect(parseSettings(text).settings.readByPoints).toBe(true)
  })

  it('saves the point colors under their comment, reads a file without them as classic, and skips one it does not know', () => {
    const { text, settings } = applySettings(SETTINGS_TEMPLATE, { pointColors: 'action' })
    expect(settings.pointColors).toBe('action')
    expect(text).toContain('# The colors of the attention point level icons')
    expect(text).toContain('pointColors: action')
    expect(parseSettings('layerView: one\n').settings.pointColors).toBe('classic')
    expectSkipped('pointColors: neon\n')
  })
})

describe('the review checkout settings', () => {
  it('gives a file written before them the keys with their template comments', () => {
    const { text, settings } = applySettings('chatAgent: claude\n', {
      checkoutIdleDays: -1,
      checkoutEnabled: false,
      checkoutSweepMinutes: 30,
    })
    expect(settings).toMatchObject({ checkoutIdleDays: -1, checkoutEnabled: false, checkoutSweepMinutes: 30 })
    expect(text).toContain('checkoutEnabled: false')
    expect(text).toContain('# Days without a chat turn before a review checkout is removed.')
    expect(text).toContain('checkoutIdleDays: -1')
    expect(text).toContain('# How often, in minutes, pr-review serve looks for idle review checkouts.')
  })

  it('skips an idle limit of zero and a sweep interval out of range', () => {
    expectSkipped('checkoutIdleDays: 0\n')
    expectSkipped('checkoutSweepMinutes: 1\n')
    expect(parseSettings('checkoutIdleDays: -1\ncheckoutEnabled: false\n').settings).toMatchObject({
      checkoutIdleDays: -1,
      checkoutEnabled: false,
    })
  })
})

describe('two saves that arrive together', () => {
  it('both land, instead of one overwriting the other', async () => {
    const store = createSettingsStore(dataDir)
    await store.ensureFile()
    const [agent, timeout] = await Promise.all([
      store.write({ chatAgent: 'codex' }),
      store.write({ chatTimeoutSec: 900 }),
    ])
    expect(agent.chatAgent).toBe('codex')
    expect(timeout.chatTimeoutSec).toBe(900)
    expect(await store.read()).toEqual({
      version: 1,
      skin: 'github',
      theme: 'auto',
      foldLevel: 'light',
      diffLayout: 'unified',
      layerView: 'all',
      readByPoints: false,
      pointColors: 'classic',
      startCollapsed: false,
      backgroundOpen: 'off',
      compactPoints: false,
      fullWidthText: false,
      hideInline: false,
      hideInlineKinds: ['points', 'comments', 'pending', 'annotations'],
      hiddenItemClick: 'reveal',
      toastCorner: 'top-right',
      chatAgent: 'codex',
      chatModel: null,
      chatTimeoutSec: 900,
      maxTurns: null,
      chatThreadPerPlace: true,
      chatStartMinimized: false,
      checkoutEnabled: true,
      checkoutIdleDays: 7,
      checkoutSweepMinutes: 60,
      canvasComment: null,
      mentionCanvas: null,
    })
  })

  it('keeps a save that the first run of the page writes its template beside', async () => {
    const store = createSettingsStore(dataDir)
    // The first settings GET writes the template while a save is in flight: the file is one
    // reader's, so the template waits for the save rather than landing on top of it.
    const [saved, written] = await Promise.all([store.write({ chatAgent: 'codex' }), store.ensureFile()])
    expect(saved.chatAgent).toBe('codex')
    expect(written).toBe(false)
    expect((await store.read()).chatAgent).toBe('codex')
  })

  it('refuses to write over a file that is a YAML list', async () => {
    const store = createSettingsStore(dataDir)
    await writeFile(store.file, '- a\n- b\n', 'utf8')
    await expect(store.write({ chatAgent: 'codex' })).rejects.toThrow(INVALID)
    expect(await readFile(store.file, 'utf8')).toBe('- a\n- b\n')
  })
})

describe('toastCorner', () => {
  it('is the top right until saved, skips a corner it does not know in the file, and refuses it in a request', async () => {
    const store = createSettingsStore(dataDir)
    expect((await store.read()).toastCorner).toBe('top-right')
    expect((await store.write({ toastCorner: 'bottom-left' })).toastCorner).toBe('bottom-left')
    expect((await store.read()).toastCorner).toBe('bottom-left')
    expectSkipped('toastCorner: top-left\n')
    expect(SettingsInputSchema.safeParse({ toastCorner: 'top-left' }).success).toBe(false)
  })
})

describe('the inline switch settings', () => {
  it('starts off, hiding every kind when on, and showing only the item a summary click asks for', () => {
    expect(DEFAULT_SETTINGS.hideInline).toBe(false)
    expect(DEFAULT_SETTINGS.hideInlineKinds).toEqual(['points', 'comments', 'pending', 'annotations'])
    expect(DEFAULT_SETTINGS.hiddenItemClick).toBe('reveal')
    expect(parseSettings(SETTINGS_TEMPLATE).settings).toEqual(DEFAULT_SETTINGS)
  })

  it('saves the switch, what it hides, and the click behavior, and reads them back', async () => {
    const store = createSettingsStore(dataDir)
    await store.ensureFile()
    const saved = await store.write({
      hideInline: true,
      hideInlineKinds: ['points', 'annotations'],
      hiddenItemClick: 'show-all',
    })
    expect(saved).toMatchObject({
      hideInline: true,
      hideInlineKinds: ['points', 'annotations'],
      hiddenItemClick: 'show-all',
    })
    const text = await readFile(store.file, 'utf8')
    expect(text).toContain('hideInline: true')
    expect(text).toContain('# What the switch hides')
    expect(await store.read()).toEqual(saved)
  })

  it('gives a file written before the switch existed its key, with its comment', () => {
    const { text, settings } = applySettings('version: 1\nskin: github\n', { hideInline: true })
    expect(settings.hideInline).toBe(true)
    expect(text).toContain('# Whether the diff hides its inline items')
  })

  it('skips no kind, a kind it does not know, or a kind named twice', () => {
    expectSkipped('hideInlineKinds: []\n')
    expectSkipped('hideInlineKinds: [points, tags]\n')
    expectSkipped('hideInlineKinds: [points, points]\n')
    expectSkipped('hiddenItemClick: open\n')
  })

  it('refuses a request with no kind, a kind it does not know, a kind named twice, or a click it does not know', () => {
    expect(SettingsInputSchema.safeParse({ hideInlineKinds: [] }).success).toBe(false)
    expect(SettingsInputSchema.safeParse({ hideInlineKinds: ['tags'] }).success).toBe(false)
    expect(SettingsInputSchema.safeParse({ hideInlineKinds: ['points', 'points'] }).success).toBe(false)
    expect(SettingsInputSchema.safeParse({ hiddenItemClick: 'open' }).success).toBe(false)
    expect(SettingsInputSchema.safeParse({ hideInline: 'yes' }).success).toBe(false)
    expect(
      SettingsInputSchema.safeParse({
        hideInline: false,
        hideInlineKinds: ['pending'],
        hiddenItemClick: 'reveal',
      }).success
    ).toBe(true)
  })
})
