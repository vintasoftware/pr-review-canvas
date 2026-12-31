import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { type Document, isMap, isScalar, type Pair, parseDocument, type Scalar, type YAMLMap } from 'yaml'
import { ConfigError } from '../config.js'
import { DEFAULT_SETTINGS, type Settings, type SettingsInput, SettingsSchema } from '../contract/settings.js'
import { readText, writeTextAtomic } from './atomic-json.js'

export const SETTINGS_FILE = 'settings.yml'

/** Written once, the first time the file is needed, so the user can edit it by hand too. */
export const SETTINGS_TEMPLATE = `# Personal pr-review settings. Gitignored: this file is yours, not the project's.
# Project-wide settings (layers, caps, canvas generation models, chat.enabled) live in
# pr-review.config.yml at the repo root.
version: 1

# The look of the page: terminal, github, or olive.
skin: ${DEFAULT_SETTINGS.skin}

# Light or dark: auto follows the operating system, light and dark pin one.
theme: auto

# How much code a review hides when it opens: light, moderate, or aggressive. The Hide code
# control on the page changes it for that page only.
foldLevel: light

# How a diff reads: unified in one column, or split with the old and new code side by side. A
# diff column too narrow for split draws unified. The layout button in the page's header and the
# s key change it here too.
diffLayout: ${DEFAULT_SETTINGS.diffLayout}

# How a review shows its layers: all on one page, or one at a time with the rail to move between
# them.
layerView: all

# Whether a review opens on its attention points, one at a time, each layer opening with its
# description and tests, with the rail's switch to move between them and the layers. Off by
# default: true opens a review on its points.
readByPoints: ${DEFAULT_SETTINGS.readByPoints}

# The colors of the attention point level icons: classic (red, amber, gray) or action (purple,
# blue, gray). The shapes say the level either way.
pointColors: ${DEFAULT_SETTINGS.pointColors}

# Whether a review opens with only its first layer open and every file closed under its name.
# false opens every layer and file, except those marked reviewed or hidden by foldLevel.
startCollapsed: false

# Open Background by default on no reviews (off), other authors’ PRs (others), or every review (all).
backgroundOpen: ${DEFAULT_SETTINGS.backgroundOpen}

# Whether a layer's list draws each attention point as one line until you open it, with a switch
# to show every point whole. false draws every point whole.
compactPoints: false

# Whether the overview summary, a layer's rationale and the PR description fill the width of their
# panel. false stops their lines at 100 characters, like the rest of the page's text.
fullWidthText: false
# Whether the diff hides its inline items, so you read the code first. The Hide comments switch
# and the i key change it. Nothing is deleted, and switching it off brings the items back. Points
# stay in the layer summary (except the Other layer's) and drafts in the review panel; comments and
# annotations show only in the diff.
hideInline: false

# What the switch hides: one or more of points, comments (earlier and carried), pending (your
# drafts), and annotations. To hide nothing, leave the switch off.
hideInlineKinds: [${DEFAULT_SETTINGS.hideInlineKinds.join(', ')}]

# What going to a hidden item does, from a point's link in the layer summary, a draft's link in the
# review panel, or the ] key: reveal shows only that item; show-all turns the switch off.
hiddenItemClick: ${DEFAULT_SETTINGS.hiddenItemClick}

# Where notifications show: top-right, or bottom-left, over the foot of the rail. In a dialog they
# show at the top right.
toastCorner: ${DEFAULT_SETTINGS.toastCorner}

# Which agent answers in the AI Chat pane: claude or codex. Canvas generation does not read
# this; generation.models in pr-review.config.yml sets the canvas generation models.
chatAgent: claude

# The model AI Chat runs, or null for the chat agent's own default. Canvas generation does not
# read this either.
chatModel: null

# How long one chat turn may take, in seconds.
chatTimeoutSec: 600

# Cap on agent turns per message, or null for the agent's own default.
maxTurns: null

# Whether ask opens the thread of the place it was asked from (an attention point, lines, a file,
# a layer), starting one the first time. false sends every ask to the open thread.
chatThreadPerPlace: true

# Whether AI Chat starts minimized behind its launcher on a wide screen, every time a review opens.
# false opens it the way you last left it.
chatStartMinimized: false

# Whether AI Chat reads a review checkout: a copy of the repository at the reviewed commit, kept
# apart from your own checkout. false reads your checkout instead, whatever branch it is on.
checkoutEnabled: true

# Days without a chat turn before a review checkout is removed. -1 never removes one for that;
# pr-review clean --all still does.
checkoutIdleDays: 7

# How often, in minutes, pr-review serve looks for idle review checkouts.
checkoutSweepMinutes: 60

# Whether publish posts the canvas as a PR/MR comment. null follows sharing.canvasComment in
# pr-review.config.yml; true or false wins over it for you.
canvasComment: null

# Whether what the review page posts names the canvas. null follows sharing.mentionCanvas
# in pr-review.config.yml; true or false wins over it for you.
mentionCanvas: null
`

export interface SettingsStore {
  /** The file's path, shown in the settings dialog. */
  file: string
  /** The saved settings, or the defaults when the file is missing. Throws on one it cannot read as YAML. */
  read(): Promise<Settings>
  /** The saved settings with a warning for each key or value this version skipped. Throws like `read`. */
  load(): Promise<LoadedSettings>
  /**
   * Writes the changed fields back, and no other. Comments, key order, and what another version
   * wrote survive, because the document is edited rather than re-serialized from a plain object.
   */
  write(input: SettingsInput): Promise<Settings>
  /** Writes the commented template when the file does not exist yet. */
  ensureFile(): Promise<boolean>
}

export function createSettingsStore(dataDir: string): SettingsStore {
  const file = path.join(dataDir, SETTINGS_FILE)

  const load = async (): Promise<LoadedSettings> => {
    const text = await readText(file)
    return text === null ? { settings: DEFAULT_SETTINGS, warnings: [] } : parseSettings(text)
  }

  /**
   * Every write runs after the one before it, so two that arrive together both land and the
   * first run's template never lands on top of a save.
   */
  let chain: Promise<unknown> = Promise.resolve()
  const queued = <T>(task: () => Promise<T>): Promise<T> => {
    const chained = chain.then(task, task)
    chain = chained.catch(() => undefined)
    return chained
  }

  const write = async (input: SettingsInput): Promise<Settings> => {
    const current = (await readText(file)) ?? SETTINGS_TEMPLATE
    const next = applySettings(current, input)
    await writeTextAtomic(file, next.text)
    return next.settings
  }

  const ensureFile = async (): Promise<boolean> => {
    if ((await readText(file)) !== null) {
      return false
    }
    await writeTextAtomic(file, SETTINGS_TEMPLATE)
    return true
  }

  return {
    file,
    read: async () => (await load()).settings,
    load,
    ensureFile: () => queued(ensureFile),
    write: input => queued(() => write(input)),
  }
}

export interface LoadedSettings {
  settings: Settings
  /** One line for each key or value this version skipped, or reads under its name before 0.6.0. */
  warnings: string[]
}

/** The settings that keep a canvas, and the mention of one, on this machine when `false`. */
const SHARING_KEYS = ['canvasComment', 'mentionCanvas'] as const

/**
 * The settings a file holds; an empty file holds the defaults. pr-review writes this file itself,
 * and versions that know different keys and values share it: after an upgrade or a downgrade, or
 * with a development build on the same project. So a key or value this version does not know is
 * skipped with a warning, and never stops a page or a command.
 *
 * A skipped one may still be a mistyped `canvasComment: false`, so sharing the file does not set is
 * then off. An unknown key that holds null cannot be that: it asks for nothing.
 */
export function parseSettings(text: string): LoadedSettings {
  const doc = parseDocument(text)
  if (doc.errors.length > 0) {
    throw invalidSettings('is not valid YAML', doc.errors[0]?.message ?? '')
  }
  const raw = doc.toJS() as unknown
  if (raw === null || raw === undefined) {
    return { settings: DEFAULT_SETTINGS, warnings: [] }
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw invalidSettings('is invalid', '(root): expected a mapping of settings')
  }
  const settings = { ...DEFAULT_SETTINGS }
  const warnings = Object.entries(LEGACY_KEYS)
    .filter(([legacy]) => legacy in raw)
    .map(
      ([legacy, key]) => `${SETTINGS_FILE}: "${legacy}" is now "${key}"; rename it, or save the settings once`
    )
  let maybeSharing: string | null = null
  for (const [key, value] of Object.entries(withChatKeys(raw))) {
    if (!isSetting(key)) {
      warnings.push(`${SETTINGS_FILE}: this version has no setting "${key}", so it is skipped`)
      if (value !== null) maybeSharing ??= key
      continue
    }
    const parsed = SettingsSchema.shape[key].safeParse(value)
    if (parsed.success) {
      Object.assign(settings, { [key]: parsed.data })
      continue
    }
    const problem = parsed.error.issues.map(issue => issue.message).join('; ')
    warnings.push(`${SETTINGS_FILE}: the value of "${key}" is skipped: ${problem}`)
    if (SHARING_KEYS.some(sharing => sharing === key)) maybeSharing ??= key
  }
  const unset = SHARING_KEYS.filter(key => settings[key] === null)
  if (maybeSharing !== null && unset.length > 0) {
    for (const key of unset) settings[key] = false
    warnings.push(
      `${SETTINGS_FILE}: in case "${maybeSharing}" was meant to turn sharing off, it is off for ${unset.join(' and ')}; fix or remove it`
    )
  }
  return { settings, warnings }
}

function isSetting(key: string): key is keyof Settings {
  return Object.hasOwn(SettingsSchema.shape, key)
}

function invalidSettings(problem: string, detail: string): ConfigError {
  return new ConfigError(
    'BAD_REQUEST',
    `${SETTINGS_FILE} ${problem}: ${detail}`,
    'fix the file, then try again'
  )
}

/**
 * The chat keys of files written before they were named for the chat: `agent` became `chatAgent`
 * and `model` became `chatModel`. A file that has both spellings keeps the new one.
 */
const LEGACY_KEYS = { agent: 'chatAgent', model: 'chatModel' } as const

function withChatKeys(raw: object): object {
  const out: Record<string, unknown> = { ...raw }
  for (const [legacy, key] of Object.entries(LEGACY_KEYS)) {
    if (legacy in out && !(key in out)) {
      out[key] = out[legacy]
    }
    delete out[legacy]
  }
  return out
}

/** The comment the template puts above each key; the template is a mapping of plain keys. */
const TEMPLATE_COMMENTS = new Map(
  (parseDocument(SETTINGS_TEMPLATE).contents as YAMLMap<Scalar<string>, unknown>).items.map(p => [
    p.key.value,
    p.key.commentBefore ?? null,
  ])
)

/**
 * Renames a legacy chat key where it stands, so its position survives, and gives it the template's
 * comment, which says the key is for the chat only. A legacy key next to its new spelling goes.
 */
function renameLegacyKeys(doc: Document): void {
  if (!isMap(doc.contents)) {
    return
  }
  for (const [legacy, key] of Object.entries(LEGACY_KEYS)) {
    if (doc.has(key)) {
      doc.delete(legacy)
      continue
    }
    const found = doc.contents.items.find(p => isScalar(p.key) && p.key.value === legacy)?.key
    if (isScalar(found)) {
      found.value = key
      found.commentBefore = TEMPLATE_COMMENTS.get(key) ?? null
    }
  }
}

/** The new file text and the settings it holds, given the old text and the changed fields. */
export function applySettings(text: string, input: SettingsInput): { text: string; settings: Settings } {
  const current = parseSettings(text).settings
  let doc = parseDocument(text)
  // parseSettings lets through a mapping or an empty file; an empty one starts from the template.
  if (!isMap(doc.contents)) {
    doc = parseDocument(SETTINGS_TEMPLATE)
  }
  renameLegacyKeys(doc)
  const changes = input.chatModel === '' ? { ...input, chatModel: null } : input
  for (const [key, value] of Object.entries(changes)) {
    // The dialog sends every field. One that did not change stays out of the file: 0.12.1 to 0.14.0
    // refuse a key they do not know, and a value skipped here is another version's to keep.
    if (value !== undefined && isSetting(key) && !isDeepStrictEqual(value, current[key])) {
      setKey(doc, key, value)
    }
  }
  const next = String(doc)
  return { text: next, settings: parseSettings(next).settings }
}

/**
 * Sets a key, and gives it the template's comment when the file did not have it yet, so a file
 * written before the key existed explains it the same way a new file does.
 */
function setKey(doc: Document, key: string, value: unknown): void {
  if (doc.has(key)) {
    doc.set(key, value)
    return
  }
  const pair = doc.createPair(key, value) as Pair<Scalar<string>, unknown>
  pair.key.commentBefore = TEMPLATE_COMMENTS.get(key) ?? null
  pair.key.spaceBefore = true
  // applySettings starts over from the template whenever the file is not a mapping.
  ;(doc.contents as YAMLMap).items.push(pair)
}
