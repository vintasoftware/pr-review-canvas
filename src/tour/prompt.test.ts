// @vitest-environment node
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { type TourContext, TourContextSchema } from '../contract/tour.js'
import { DEFAULT_PROJECT_CONFIG } from '../project-config.js'
import { makeTestContext, type TestContext } from '../testing/fakes.js'
import { ghFor42, gitFor42 } from '../testing/synthetic.js'
import { prepareTour } from './prepare.js'
import { renderTourPrompt } from './prompt.js'

let t: TestContext | undefined
afterEach(() => t?.cleanup())

const EXTRAS = { writing: 'Write plainly.\n', sceneGuidePath: '/g.md', guidePath: 'docs/pr-tour.md' }

/** The context and the patches prepare wrote for the synthetic pull request. */
async function prepared(): Promise<{ context: TourContext; patches: Record<string, string> }> {
  t = await makeTestContext({ git: gitFor42(), gh: ghFor42() })
  const result = await prepareTour(t.ctx, { kind: 'pr', number: 42 }, { force: false, log: () => undefined })
  const context = TourContextSchema.parse(JSON.parse(await readFile(result.contextPath, 'utf8')))
  const { patches } = await t.ctx.derived.ensure(context)
  return { context, patches }
}

describe('renderTourPrompt', () => {
  it('names the guide where the project keeps it, whether the file is there or not', async () => {
    t = await makeTestContext({
      git: gitFor42(),
      gh: ghFor42(),
      projectConfig: {
        config: {
          ...DEFAULT_PROJECT_CONFIG,
          tour: { ...DEFAULT_PROJECT_CONFIG.tour, guide: 'notes/tours.md' },
        },
        warnings: [],
        source: null,
      },
    })
    t.ctx.config.repoRoot = t.dataDir
    const prepare = () =>
      prepareTour(t!.ctx, { kind: 'pr', number: 42 }, { force: true, log: () => undefined })
    const missing = await prepare()
    expect(missing.guide).toBeNull()
    expect(await readFile(missing.promptPath, 'utf8')).toContain(
      'The project has no guide at `notes/tours.md`'
    )
    await mkdir(path.join(t.dataDir, 'notes'))
    await writeFile(path.join(t.dataDir, 'notes', 'tours.md'), '# Guide\n')
    const found = await prepare()
    expect(found.guide).toBe('notes/tours.md')
    expect(await readFile(found.promptPath, 'utf8')).toContain('The guide (`notes/tours.md`)')
  })

  it('says when no file counts as a test, and when micro-worlds are off', async () => {
    const { context, patches } = await prepared()
    const off: TourContext = {
      ...context,
      tests: { patterns: [] },
      options: { ...context.options, microWorld: false },
    }
    expect(renderTourPrompt(off, patches, '{{TEST_PATTERNS}}\n{{MICRO_WORLD}}', EXTRAS)).toBe(
      'no pattern, so no file counts as a test here\n' +
        'Micro-worlds are off for this project (`tour.microWorld`): write no `.micro.html` file.'
    )
  })

  it('inlines only the files that have a patch', async () => {
    const { context, patches } = await prepared()
    const added = context.files.find(f => f.path === 'src/new.ts')
    if (added === undefined) throw new Error('synthetic diff')
    const { [added.key]: _dropped, ...rest } = patches
    const diffs = renderTourPrompt(context, rest, '{{DIFFS}}', EXTRAS)
    expect(diffs).toContain('#### `src/app.ts`')
    // A binary file's patch is empty, and a file the patches leave out has none.
    expect(diffs).not.toContain('#### `assets/logo.png`')
    expect(diffs).not.toContain('#### `src/new.ts`')
  })

  it("inlines up to the project's limit, in a fence no line of the patch closes", async () => {
    const { context, patches } = await prepared()
    const short = renderTourPrompt(context, patches, '{{DIFFS}}', { ...EXTRAS, inlineDiffMaxLines: 1 })
    expect(short).toContain('above the 1-line inline limit, so it is not inlined')
    const app = context.files.find(f => f.path === 'src/app.ts')
    if (app === undefined) throw new Error('synthetic diff')
    const fenced = renderTourPrompt(
      context,
      { ...patches, [app.key]: `${patches[app.key]}\n@@ -20,1 +21,2 @@\n \`\`\`\`\n+text` },
      '{{DIFFS}}',
      EXTRAS
    )
    expect(fenced).toContain('`````diff\n### hunk ')
    expect(fenced).toContain('+text\n`````')
  })
})
