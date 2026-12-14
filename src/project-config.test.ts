// @vitest-environment node
import { copyFile, mkdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { TEXT_CAPS } from './contract/review-artifact.js'
import { ConfigError } from './config.js'
import {
  DEFAULT_PROJECT_CONFIG,
  loadProjectConfig,
  mergeProjectConfig,
  PROJECT_CONFIG_FILE,
  ProjectConfigSchema,
} from './project-config.js'
import { DEFAULT_TEST_PATTERNS } from './review/test-paths.js'
import { PACKAGE_ROOT } from './server/context.js'
import { makeTempDir } from './testing/fakes.js'

describe('mergeProjectConfig', () => {
  it('keeps prompt overrides and rejects misspelled template names or empty paths', () => {
    const prompts = { 'generation-format.md': 'docs/prompts/format.md', 'chat-seed.md': '/shared/chat.md' }
    expect(mergeProjectConfig({ prompts }).config.prompts).toEqual(prompts)
    expect(() => mergeProjectConfig({ prompts: { 'typo.md': 'x' } })).toThrow(/is invalid: prompts/)
    expect(() => mergeProjectConfig({ prompts: { 'chat-seed.md': '' } })).toThrow(/is invalid: prompts/)
  })

  it('fills every missing key from the defaults', () => {
    expect(mergeProjectConfig({})).toEqual({ config: DEFAULT_PROJECT_CONFIG, warnings: [] })
    expect(mergeProjectConfig({}).config.layers).toEqual([])
  })

  it('takes user values and keeps caps overrides', () => {
    const { config, warnings } = mergeProjectConfig({
      rulebook: 'docs/REVIEW.md',
      layers: [{ id: 'one', title: 'One', description: 'd', paths: ['a/**'] }],
      highRisk: [{ pattern: '**/x', label: 'x' }],
      generation: { maxRepairRounds: 5, caps: { rationale: 500 }, models: { codex: 'gpt-6-sol' } },
      chat: { enabled: false },
    })
    expect(warnings).toEqual([])
    expect(config).toEqual({
      version: 1,
      rulebook: 'docs/REVIEW.md',
      layers: [{ id: 'one', title: 'One', description: 'd', paths: ['a/**'] }],
      highRisk: [{ pattern: '**/x', label: 'x' }],
      generation: {
        mode: 'strict',
        maxRepairRounds: 5,
        inlineDiffMaxLines: 1500,
        smallPrHunks: 10,
        models: { claude: 'opus', codex: 'gpt-6-sol' },
        caps: { rationale: 500 },
      },
      tests: { patterns: [...DEFAULT_TEST_PATTERNS] },
      chat: { enabled: false },
      canvas: { keepForIdenticalDiff: true, incremental: true },
      sharing: { canvasComment: true, mentionCanvas: true, viewerLink: false },
      coverage: { enabled: true },
    })
    expect(ProjectConfigSchema.parse(config)).toEqual(config)
    const allCaps = Object.fromEntries(Object.keys(TEXT_CAPS).map(k => [k, 1]))
    expect(mergeProjectConfig({ generation: { caps: allCaps } }).config.generation.caps).toEqual(allCaps)
    expect(() => mergeProjectConfig({ generation: { caps: { unknown: 1 } } })).toThrow(
      'generation.caps: Unrecognized key: "unknown"'
    )
    const noTests = mergeProjectConfig({ tests: { patterns: [] } })
    expect(noTests.config.tests).toEqual({ patterns: [] })
    expect(noTests.warnings).toEqual([
      'pr-review.config.yml: "tests.patterns" is empty, so no file counts as a test',
    ])
    expect(mergeProjectConfig({ tests: { patterns: ['**/test_*.py'] } }).config.tests).toEqual({
      patterns: ['**/test_*.py'],
    })
    expect(mergeProjectConfig({ generation: {}, chat: {} }).config.generation).toEqual({
      mode: 'strict',
      maxRepairRounds: 3,
      inlineDiffMaxLines: 1500,
      smallPrHunks: 10,
      models: { claude: 'opus' },
    })
    expect(
      mergeProjectConfig({ generation: { models: { claude: 'sonnet' } } }).config.generation.models
    ).toEqual({
      claude: 'sonnet',
    })
    expect(() => mergeProjectConfig({ generation: { models: { claude: '' } } })).toThrow(
      /is invalid: generation\.models/
    )
    expect(mergeProjectConfig({ generation: { smallPrHunks: 25 } }).config.generation.smallPrHunks).toBe(25)
  })

  it.each(['strict', 'surfacing'] as const)('accepts the %s generation mode', mode => {
    expect(mergeProjectConfig({ generation: { mode } })).toEqual({
      config: { ...DEFAULT_PROJECT_CONFIG, generation: { ...DEFAULT_PROJECT_CONFIG.generation, mode } },
      warnings: [],
    })
  })

  it('reads the canvas settings and defaults both to on', () => {
    const on = { keepForIdenticalDiff: true, incremental: true }
    expect(mergeProjectConfig({}).config.canvas).toEqual(on)
    expect(mergeProjectConfig({ canvas: {} }).config.canvas).toEqual(on)
    expect(mergeProjectConfig({ canvas: { keepForIdenticalDiff: false } }).config.canvas).toEqual({
      keepForIdenticalDiff: false,
      incremental: true,
    })
    expect(mergeProjectConfig({ canvas: { incremental: false } }).config.canvas).toEqual({
      keepForIdenticalDiff: true,
      incremental: false,
    })
    expect(() => mergeProjectConfig({ canvas: { keepForIdenticalDiff: 'no' } })).toThrow(
      'canvas.keepForIdenticalDiff'
    )
  })

  it('reads the coverage settings: on, with the report paths found by looking, unless named', () => {
    expect(mergeProjectConfig({}).config.coverage).toEqual({ enabled: true })
    expect(mergeProjectConfig({ coverage: {} }).config.coverage).toEqual({ enabled: true })
    expect(mergeProjectConfig({ coverage: { enabled: false } }).config.coverage).toEqual({ enabled: false })
    const named = mergeProjectConfig({
      coverage: { reports: ['frontend/coverage/lcov.info', 'backend/coverage.xml'] },
    })
    expect(named).toEqual({
      config: expect.objectContaining({
        coverage: { enabled: true, reports: ['frontend/coverage/lcov.info', 'backend/coverage.xml'] },
      }),
      warnings: [],
    })
    expect(() => mergeProjectConfig({ coverage: { enabled: 'yes' } })).toThrow(
      /is invalid: coverage\.enabled/
    )
    expect(() => mergeProjectConfig({ coverage: { reports: [''] } })).toThrow(/is invalid: coverage\.reports/)
  })

  it('warns that an empty coverage.reports list reads no report', () => {
    const { config, warnings } = mergeProjectConfig({ coverage: { reports: [] } })
    expect(config.coverage).toEqual({ enabled: true, reports: [] })
    expect(warnings).toEqual([
      `${PROJECT_CONFIG_FILE}: "coverage.reports" is empty, so no coverage report is read`,
    ])
  })

  it('reads the sharing settings, defaulting the comment and mentions to on and the viewer link to off', () => {
    expect(mergeProjectConfig({}).config.sharing).toEqual({
      canvasComment: true,
      mentionCanvas: true,
      viewerLink: false,
    })
    expect(mergeProjectConfig({ sharing: { canvasComment: false } }).config.sharing).toEqual({
      canvasComment: false,
      mentionCanvas: true,
      viewerLink: false,
    })
    expect(mergeProjectConfig({ sharing: { mentionCanvas: false } }).config.sharing).toEqual({
      canvasComment: true,
      mentionCanvas: false,
      viewerLink: false,
    })
    expect(() => mergeProjectConfig({ sharing: { canvasComment: 'no' } })).toThrow('sharing.canvasComment')
  })

  it.each([
    ['https://viewer.example.com', true],
    ['https://example.com/tools/viewer/', true],
    ['http://127.0.0.1:4174', true],
    ['http://localhost:4174/', true],
    ['http://viewer.example.com', false],
    ['https://viewer.example.com/?pr=a/b/1', false],
    ['https://viewer.example.com/#x', false],
    ['https://user:pass@viewer.example.com', false],
    ['javascript:alert(1)', false],
    ['viewer.example.com', false],
  ])('takes %s as sharing.viewerLink: %s', (link, ok) => {
    const merge = (): unknown => mergeProjectConfig({ sharing: { viewerLink: link } })
    if (ok) {
      expect(merge()).toEqual({
        config: {
          ...DEFAULT_PROJECT_CONFIG,
          sharing: { ...DEFAULT_PROJECT_CONFIG.sharing, viewerLink: link },
        },
        warnings: [],
      })
    } else {
      expect(merge).toThrow('sharing.viewerLink')
    }
  })

  it('refuses true for sharing.viewerLink, which needs an address', () => {
    // Beside a valid `canvasComment: false`, which no default may turn back on.
    expect(() => mergeProjectConfig({ sharing: { canvasComment: false, viewerLink: true } })).toThrow(
      /^pr-review\.config\.yml is invalid: sharing\.viewerLink: /
    )
  })

  it('refuses a key it does not know, at any depth, so a misspelled one cannot leave sharing on', () => {
    expect(() => mergeProjectConfig({ sharing: { canvasComent: false } })).toThrow(
      'sharing: Unrecognized key: "canvasComent"'
    )
    expect(() => mergeProjectConfig({ Sharing: { canvasComment: false } })).toThrow(
      '(root): Unrecognized key: "Sharing"'
    )
    expect(() => mergeProjectConfig({ chat: { enable: false } })).toThrow('chat: Unrecognized key')
    expect(() => mergeProjectConfig({ highRisk: [{ pattern: 'x', label: 'X', why: 'y' }] })).toThrow(
      'highRisk.0: Unrecognized key'
    )
  })

  it('refuses an unknown generation mode', () => {
    expect(() => mergeProjectConfig({ generation: { mode: 'relaxed' } })).toThrow(/generation\.mode/)
  })

  it.each([null, [], 'layers: []'])('refuses a non-object config: %j', raw => {
    expect(() => mergeProjectConfig(raw)).toThrow(/^pr-review\.config\.yml is invalid: \(root\): /)
  })

  it('names every value that does not fit, in a ConfigError with a hint', () => {
    const merge = (): unknown => mergeProjectConfig({ layers: 'nope', generation: { maxRepairRounds: -1 } })
    expect(merge).toThrow(ConfigError)
    expect(merge).toThrow(/^pr-review\.config\.yml is invalid: layers: .*generation\.maxRepairRounds/)
    expect(merge).toThrow(expect.objectContaining({ hint: 'fix the file, then try again' }))
  })

  it('accepts empty layers and warns about duplicate ids', () => {
    expect(mergeProjectConfig({ layers: [] })).toEqual({ config: DEFAULT_PROJECT_CONFIG, warnings: [] })
    const dup = { id: 'a', title: 'A', description: '' }
    expect(mergeProjectConfig({ layers: [dup, dup] }).warnings).toEqual([
      'pr-review.config.yml: duplicate layer id "a"',
    ])
  })
})

describe('loadProjectConfig', () => {
  let dir: string
  beforeEach(async () => {
    dir = await makeTempDir()
  })
  afterEach(() => rm(dir, { recursive: true, force: true }))

  it('returns defaults when the file is absent', async () => {
    expect(await loadProjectConfig(dir)).toEqual({
      config: DEFAULT_PROJECT_CONFIG,
      warnings: [],
      source: null,
    })
  })

  it('reads YAML and reports the source file', async () => {
    await writeFile(path.join(dir, 'pr-review.config.yml'), 'version: 1\nchat:\n  enabled: false\n')
    const loaded = await loadProjectConfig(dir)
    expect(loaded.source).toBe(path.join(dir, 'pr-review.config.yml'))
    expect(loaded.config.chat).toEqual({ enabled: false })
    expect(loaded.warnings).toEqual([])
  })

  it('treats an empty file as defaults and refuses invalid YAML', async () => {
    await writeFile(path.join(dir, 'pr-review.config.yml'), '')
    expect((await loadProjectConfig(dir)).config).toEqual(DEFAULT_PROJECT_CONFIG)
    await writeFile(path.join(dir, 'pr-review.config.yml'), 'layers: [\n')
    await expect(loadProjectConfig(dir)).rejects.toThrow(/^pr-review\.config\.yml is not valid YAML: /)
  })

  it('takes REVIEW.md, code_review.md, or code-review.md at the root, in any case, as the rulebook', async () => {
    // A directory by one of those names is not a rulebook.
    await mkdir(path.join(dir, 'review.md'))
    await writeFile(path.join(dir, 'Code-Review.md'), 'hyphen')
    expect((await loadProjectConfig(dir)).config.rulebook).toBe('Code-Review.md')
    await writeFile(path.join(dir, 'CODE_REVIEW.MD'), 'underscore')
    expect((await loadProjectConfig(dir)).config.rulebook).toBe('CODE_REVIEW.MD')
    await rm(path.join(dir, 'review.md'), { recursive: true })
    await writeFile(path.join(dir, 'REVIEW.md'), 'review')
    expect((await loadProjectConfig(dir)).config.rulebook).toBe('REVIEW.md')
    // With review.md beside it on a case-sensitive file system, still REVIEW.md, every time.
    await writeFile(path.join(dir, 'review.md'), 'review')
    expect((await loadProjectConfig(dir)).config.rulebook).toBe('REVIEW.md')
    // The defaults stay as they are for every other project.
    expect(DEFAULT_PROJECT_CONFIG.rulebook).toBeUndefined()
  })

  it('keeps the configured rulebook, and finds one when the config sets none', async () => {
    await writeFile(path.join(dir, 'REVIEW.md'), 'review')
    await writeFile(path.join(dir, 'pr-review.config.yml'), 'rulebook: docs/STANDARDS.md\n')
    expect((await loadProjectConfig(dir)).config.rulebook).toBe('docs/STANDARDS.md')
    await writeFile(path.join(dir, 'pr-review.config.yml'), 'chat:\n  enabled: false\n')
    expect((await loadProjectConfig(dir)).config).toMatchObject({
      rulebook: 'REVIEW.md',
      chat: { enabled: false },
    })
    await writeFile(path.join(dir, 'pr-review.config.yml'), 'rulebook: ""\n')
    await expect(loadProjectConfig(dir)).rejects.toThrow(/is invalid: rulebook/)
  })

  it('loads the shipped example without warnings', async () => {
    await copyFile(
      path.join(PACKAGE_ROOT, 'pr-review.config.example.yml'),
      path.join(dir, 'pr-review.config.yml')
    )
    const loaded = await loadProjectConfig(dir)
    expect(loaded.warnings).toEqual([])
    expect(loaded.config.generation).toEqual(DEFAULT_PROJECT_CONFIG.generation)
    expect(loaded.config.layers).toEqual([])
    expect(loaded.config.highRisk).toEqual([
      { pattern: '**/migrations/**', label: 'schema' },
      { pattern: '**/*auth*', label: 'auth' },
    ])
  })
})
