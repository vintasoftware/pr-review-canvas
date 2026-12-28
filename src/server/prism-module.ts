import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { LANG_BY_EXT } from '../../static/js/lang.js'

const require = createRequire(import.meta.url)

/**
 * Add-ons, each under the grammar it adds to: the numbers, units and colors of CSS, the tags and
 * types of JSDoc in JavaScript, and in JavaScript and TypeScript the name after a dot and the names
 * of types.
 */
const EXTRAS: Record<string, string[]> = { css: ['css-extras'], javascript: ['jsdoc', 'js-extras'] }

let whole: string | undefined

/**
 * Prism with the grammars of `langs`, as the text of one ES module. Prism 1 ships no ES module:
 * its core and each grammar are scripts that share the name `Prism`. Joined in one function, that
 * name is the `var` the core declares, so no bundler is needed.
 */
function join(langs: string[]): string {
  const root = path.dirname(require.resolve('prismjs/package.json'))
  const file = (rel: string): string => readFileSync(path.join(root, rel), 'utf8')
  const components = require(path.join(root, 'components.json')) as { languages: Record<string, unknown> }
  const getLoader = require(path.join(root, 'dependencies.js')) as (
    components: unknown,
    load: string[]
  ) => { getIds(): string[] }
  // Each grammar after the ones it extends. A name Prism has no grammar for, such as `prisma`,
  // comes back as it went in.
  const load = (names: string[]): string[] =>
    getLoader(components, names)
      .getIds()
      .filter(id => id in components.languages)
  // HTML colors its scripts and styles with these two, where they are loaded.
  const asked = langs.includes('markup') ? [...langs, 'css', 'javascript'] : langs
  const ids = load([...asked, ...load(asked).flatMap(id => EXTRAS[id] ?? [])])
  // The loader puts `js-extras` after TypeScript. TypeScript copies JavaScript's grammar when it
  // loads, so it has the add-on only when the add-on comes first.
  if (ids.includes('js-extras')) {
    ids.splice(ids.indexOf('javascript') + 1, 0, ...ids.splice(ids.indexOf('js-extras'), 1))
  }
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
    readFileSync(new URL('./prism-settings.js', import.meta.url), 'utf8'),
    'return Prism })()',
    '',
  ].join(';\n')
}

/** Prism for the canvas, with every grammar of `LANG_BY_EXT`, joined once; or for `langs` only. */
export function prismModule(langs?: string[]): string {
  return langs === undefined ? (whole ??= join([...new Set(Object.values(LANG_BY_EXT))])) : join(langs)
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
    load: id => (id === '\0prism' ? prismModule() : undefined),
  }
}
