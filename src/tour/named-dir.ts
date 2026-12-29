// The tour dir a command line names, read before the context is built so the data dir can follow
// it. On its own so `commands.ts` can read it without importing the tour commands, which import
// `commands.ts` themselves.
import { parseArgs } from 'node:util'

export const TOUR_VALIDATE_OPTIONS = { tour: { type: 'string' }, human: { type: 'boolean' } } as const
export const TOUR_BUILD_OPTIONS = {
  agent: { type: 'string' },
  model: { type: 'string' },
  harness: { type: 'string' },
  'allow-stale': { type: 'boolean' },
} as const
export const TOUR_LINK_OPTIONS = { url: { type: 'string' }, shared: { type: 'boolean' } } as const
export const TOUR_PREVIEW_OPTIONS = { landmark: { type: 'string' }, picture: { type: 'string' } } as const

/** The tour dir of `tour validate --tour <dir>`, `tour preview <dir>`, `tour build <dir>`, or `tour link <dir>`; undefined otherwise. Never throws. */
export function namedTourDir(argv: string[]): string | undefined {
  const [step, ...rest] = argv
  if (step === 'validate') {
    const { tour } = parseArgs({
      args: rest,
      options: TOUR_VALIDATE_OPTIONS,
      allowPositionals: true,
      strict: false,
    }).values
    return typeof tour === 'string' ? tour : undefined
  }
  const options =
    step === 'build'
      ? TOUR_BUILD_OPTIONS
      : step === 'link'
        ? TOUR_LINK_OPTIONS
        : step === 'preview'
          ? TOUR_PREVIEW_OPTIONS
          : null
  if (options === null) return undefined
  return parseArgs({ args: rest, options, allowPositionals: true, strict: false }).positionals[0]
}
