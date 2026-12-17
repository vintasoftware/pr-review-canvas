import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { LANG_BY_EXT } from '../../static/js/lang.js'

const require = createRequire(import.meta.url)

/** Add-ons to the grammars: the numbers, units and colors of CSS, and the tags and types of JSDoc. */
const EXTRAS = ['css-extras', 'jsdoc']

/** The folder of the installed `prismjs` package. */
export function prismRoot(): string {
  return path.dirname(require.resolve('prismjs/package.json'))
}

/**
 * Prism with the grammars of `LANG_BY_EXT`, as the text of one ES module. Prism 1 ships no ES
 * module: its core and each grammar are scripts that share the name `Prism`. Joined in one
 * function, that name is the `var` the core declares, so no bundler is needed.
 */
export function prismModule(root: string): string {
  const file = (rel: string): string => readFileSync(path.join(root, rel), 'utf8')
  const components = require(path.join(root, 'components.json')) as { languages: Record<string, unknown> }
  const getLoader = require(path.join(root, 'dependencies.js')) as (
    components: unknown,
    load: string[]
  ) => { getIds(): string[] }
  // Each grammar after the ones it extends. A name Prism has no grammar for, such as `prisma`,
  // comes back as it went in.
  const ids = getLoader(components, [...new Set(Object.values(LANG_BY_EXT)), ...EXTRAS])
    .getIds()
    .filter(id => id in components.languages)
  return [
    // The core is a CommonJS module too. Where these two names exist, as in Vitest, it would
    // export itself a second way.
    'export default (function () { var module, global',
    file('components/prism-core.min.js'),
    // Without this, the core highlights every `<code class="language-…">` of the page by itself.
    'Prism.manual = true',
    ...ids.map(id => file(`components/prism-${id}.min.js`)),
    // Prism's classes are plain words, such as `title` and `code`, that the page's CSS uses too.
    file('plugins/custom-class/prism-custom-class.min.js'),
    "Prism.plugins.customClass.prefix('prism-')",
    'return Prism })()',
    '',
  ].join(';\n')
}

/** For Vite and Vitest: the bare name `prism`, which the local server's import map gives the page. */
export function prismPlugin(): {
  name: string
  resolveId(id: string): string | undefined
  load(id: string): string | undefined
} {
  return {
    name: 'prism-module',
    resolveId: id => (id === 'prism' ? '\0prism' : undefined),
    load: id => (id === '\0prism' ? prismModule(prismRoot()) : undefined),
  }
}
