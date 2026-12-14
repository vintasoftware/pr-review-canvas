// @vitest-environment node
import { readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ConfigError } from '../config.js'
import { DEFAULT_SETTINGS, SettingsInputSchema } from '../contract/settings.js'
import { makeTempDir } from '../testing/fakes.js'
import { applySettings, createSettingsStore, parseSettings, SETTINGS_TEMPLATE } from './settings-store.js'

let dataDir: string
const INVALID = /^settings\.yml is invalid: /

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
      showCoverage: true,
      showCoveredLines: false,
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
      showCoverage: true,
      showCoveredLines: false,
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

  it('stops on a value that does not fit, a key it does not know, or a file that is not a mapping', () => {
    expect(() => parseSettings('canvasComent: false\n')).toThrow(
      'settings.yml is invalid: (root): Unrecognized key: "canvasComent"'
    )
    expect(() => parseSettings('canvasComment: no\n')).toThrow('settings.yml is invalid: canvasComment: ')
    expect(() => parseSettings('canvasComment: no\n')).toThrow(
      expect.objectContaining({ hint: 'fix the file, then try again' })
    )
    expect(() => parseSettings('chatAgent: gemini\n')).toThrow(INVALID)
    expect(() => parseSettings('chatTimeoutSec: 5\n')).toThrow(INVALID)
    expect(() => parseSettings('foldLevel: everything\n')).toThrow(INVALID)
    expect(() => parseSettings('backgroundOpen: sometimes\n')).toThrow(INVALID)
    expect(() => parseSettings('- a\n- b\n')).toThrow(INVALID)
    expect(() => parseSettings('just a string')).toThrow(INVALID)
    expect(parseSettings('').settings).toEqual(DEFAULT_SETTINGS)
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

  it('writes every field the schema names, so a hand-edited file gains what it lacks', () => {
    const { text } = applySettings('chatAgent: claude\n', {})
    expect(text).toContain('version: 1')
    expect(text).toContain('layerView: all')
    expect(text).toContain('chatModel: null')
    expect(text).toContain('maxTurns: null')
    expect(text).toContain('canvasComment: null')
    expect(text).toContain('mentionCanvas: null')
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

  it('saves the layer view under its comment, and refuses one it does not know', () => {
    const { text, settings } = applySettings(SETTINGS_TEMPLATE, { layerView: 'one' })
    expect(settings.layerView).toBe('one')
    expect(text).toContain('# How a review shows its layers')
    expect(text).toContain('layerView: one')
    expect(() => parseSettings('layerView: some\n')).toThrow(INVALID)
  })

  it('reads the layers alone unless the file turns reading by points on, and saves the choice under its comment', () => {
    expect(parseSettings('layerView: one\n').settings.readByPoints).toBe(false)
    const { text, settings } = applySettings(SETTINGS_TEMPLATE, { readByPoints: true })
    expect(settings.readByPoints).toBe(true)
    expect(text).toContain('# Whether a review opens on its attention points')
    expect(text).toContain('readByPoints: true')
    expect(parseSettings(text).settings.readByPoints).toBe(true)
  })

  it('saves the point colors under their comment, reads a file without them as classic, and refuses one it does not know', () => {
    const { text, settings } = applySettings(SETTINGS_TEMPLATE, { pointColors: 'action' })
    expect(settings.pointColors).toBe('action')
    expect(text).toContain('# The colors of the attention point level icons')
    expect(text).toContain('pointColors: action')
    expect(parseSettings('layerView: one\n').settings.pointColors).toBe('classic')
    expect(() => parseSettings('pointColors: neon\n')).toThrow(INVALID)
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

  it('refuses an idle limit of zero and a sweep interval out of range', () => {
    expect(() => parseSettings('checkoutIdleDays: 0\n')).toThrow(INVALID)
    expect(() => parseSettings('checkoutSweepMinutes: 1\n')).toThrow(INVALID)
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
      showCoverage: true,
      showCoveredLines: false,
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

  it('saves the coverage switches with their comments, reads them back, and shows only the gaps by default', async () => {
    expect(DEFAULT_SETTINGS.showCoverage).toBe(true)
    expect(DEFAULT_SETTINGS.showCoveredLines).toBe(false)
    const store = createSettingsStore(dataDir)
    await store.ensureFile()
    expect(await readFile(store.file, 'utf8')).toContain('# Whether added lines show the coverage dots')
    expect(await readFile(store.file, 'utf8')).toContain('# Whether covered lines get a dot too')
    expect(await store.write({ showCoveredLines: true })).toMatchObject({ showCoveredLines: true })
    expect(await readFile(store.file, 'utf8')).toContain('showCoveredLines: true')
    expect(await store.write({ showCoverage: false })).toMatchObject({ showCoverage: false })
    expect(await readFile(store.file, 'utf8')).toContain('showCoverage: false')
    expect((await store.read()).showCoverage).toBe(false)
    const { text, settings } = applySettings('version: 1\nskin: github\n', { showCoverage: false })
    expect(settings.showCoverage).toBe(false)
    expect(text).toContain('# Whether added lines show the coverage dots')
    expect(() => parseSettings('showCoverage: maybe\n')).toThrow('settings.yml is invalid: showCoverage: ')
    expect(() => parseSettings('showCoveredLines: maybe\n')).toThrow(
      'settings.yml is invalid: showCoveredLines: '
    )
    expect(SettingsInputSchema.safeParse({ showCoverage: 'no' }).success).toBe(false)
  })

  it('gives a file written before the switch existed its keys, with their comments', () => {
    const { text, settings } = applySettings('version: 1\nskin: github\n', { hideInline: true })
    expect(settings.hideInline).toBe(true)
    expect(text).toContain('# Whether the diff hides its inline items')
    expect(text).toContain('# What going to a hidden item does')
  })

  it('refuses no kind, a kind it does not know, or a kind named twice', () => {
    expect(() => parseSettings('hideInlineKinds: []\n')).toThrow(INVALID)
    expect(() => parseSettings('hideInlineKinds: [points, tags]\n')).toThrow(INVALID)
    expect(() => parseSettings('hideInlineKinds: [points, points]\n')).toThrow(INVALID)
    expect(() => parseSettings('hiddenItemClick: open\n')).toThrow(INVALID)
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
