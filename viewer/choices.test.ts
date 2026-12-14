import { DEFAULT_SETTINGS } from '../src/contract/settings.js'
import { readChoices, saveChoices, settingsResponse } from './choices.js'

function memoryStorage(initial: Record<string, string> = {}) {
  const items = new Map(Object.entries(initial))
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
  } as unknown as Storage
}

it('keeps every Reading-tab choice, and reads it back over the defaults', () => {
  const storage = memoryStorage()
  expect(readChoices(storage).layerView).toBe(DEFAULT_SETTINGS.layerView)
  const reading = {
    foldLevel: 'aggressive',
    backgroundOpen: 'off',
    diffLayout: 'split',
    layerView: 'one',
    readByPoints: true,
    startCollapsed: true,
    compactPoints: true,
    fullWidthText: true,
    pointColors: 'action',
    hideInlineKinds: ['comments'],
    hiddenItemClick: 'show-all',
    showCoverage: false,
    showCoveredLines: true,
  } as const
  saveChoices(storage, reading)
  expect(readChoices(storage)).toEqual({ ...readChoices(memoryStorage()), ...reading })
  // A later save of one choice, as the header's switches send, keeps the others.
  expect(saveChoices(storage, { hideInline: true })).toMatchObject({ ...reading, hideInline: true })
})

it('keeps the choices a reader saved under the first key, and refuses an invalid save', () => {
  const storage = memoryStorage({ 'pr-review-viewer:appearance': '{"skin":"olive","diffLayout":"split"}' })
  expect(readChoices(storage)).toMatchObject({ skin: 'olive', diffLayout: 'split' })
  expect(saveChoices(storage, { layerView: 'sideways' })).toMatchObject({ skin: 'olive' })
  expect(readChoices(storage).layerView).toBe(DEFAULT_SETTINGS.layerView)
  expect(readChoices(memoryStorage({ 'pr-review-viewer:appearance': 'not json' }))).toEqual(
    readChoices(memoryStorage())
  )
  expect(readChoices(null)).toEqual(readChoices(memoryStorage()))
})

it('answers the settings dialog with the saved choices and chat off', () => {
  const choices = readChoices(memoryStorage({ 'pr-review-viewer:appearance': '{"layerView":"one"}' }))
  const answer = settingsResponse(choices)
  expect(answer.settings).toMatchObject({ ...DEFAULT_SETTINGS, layerView: 'one' })
  expect(answer.project.chatEnabled).toBe(false)
})

it('keeps the choices for the page when the browser refuses to store them', () => {
  const refusing = {
    getItem: () => null,
    setItem: () => {
      throw new Error('QuotaExceededError')
    },
  } as unknown as Storage
  expect(saveChoices(refusing, { layerView: 'one' }).layerView).toBe('one')
})
