// The reader's display and reading choices: what the local app keeps in its settings file, the
// viewer keeps in this browser. None of it is sensitive, so it stays in localStorage as it is.
import type { z } from 'zod'
import { DEFAULT_SETTINGS, type SettingsResponse, SettingsSchema } from '../src/contract/settings.js'

/** Kept under the key the first viewer used, so choices readers saved before survive. */
const CHOICES_KEY = 'pr-review-viewer:appearance'

/**
 * What the header saves (skin, theme, diff layout, the inline switch, the coverage dots), and the
 * Reading tab.
 */
export const ChoicesSchema = SettingsSchema.pick({
  skin: true,
  theme: true,
  diffLayout: true,
  hideInline: true,
  foldLevel: true,
  backgroundOpen: true,
  layerView: true,
  readByPoints: true,
  startCollapsed: true,
  compactPoints: true,
  fullWidthText: true,
  pointColors: true,
  hideInlineKinds: true,
  hiddenItemClick: true,
  showCoverage: true,
  showCoveredLines: true,
})
export type Choices = z.infer<typeof ChoicesSchema>

/** The saved choices, with the defaults for those not saved; a set that no longer parses is dropped. */
export function readChoices(storage: Storage | null): Choices {
  const fallback = ChoicesSchema.parse(DEFAULT_SETTINGS)
  try {
    const stored: unknown = JSON.parse(storage?.getItem(CHOICES_KEY) ?? '{}')
    const parsed = ChoicesSchema.safeParse({ ...fallback, ...(stored as object) })
    return parsed.success ? parsed.data : fallback
  } catch {
    return fallback
  }
}

/** Saves `input` over the saved choices, unless it holds one that is not valid, and returns them all. */
export function saveChoices(storage: Storage | null, input: unknown): Choices {
  const current = readChoices(storage)
  const parsed = ChoicesSchema.safeParse({ ...current, ...(input as object) })
  const next = parsed.success ? parsed.data : current
  try {
    storage?.setItem(CHOICES_KEY, JSON.stringify(next))
  } catch {
    // Kept for this page only.
  }
  return next
}

/**
 * The settings dialog's answer. The viewer reads no project config and draws only the Reading
 * tab (static/js/settings.js), so the project part says chat is off and holds no more.
 */
export function settingsResponse(choices: Choices): SettingsResponse {
  return {
    settings: { ...DEFAULT_SETTINGS, ...choices },
    overrides: {},
    file: 'kept in this browser',
    project: { chatEnabled: false } as SettingsResponse['project'],
  }
}
