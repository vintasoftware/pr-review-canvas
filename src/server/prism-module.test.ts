// @vitest-environment node
import Prism from 'prism'
import { LANG_BY_EXT } from '../../static/js/lang.js'
import { prismModule, prismPlugin, prismRoot } from './prism-module.js'

describe('prismModule', () => {
  it('is one ES module with a grammar for every language of LANG_BY_EXT that Prism knows', () => {
    const code = prismModule(prismRoot())
    expect(code.startsWith('export default (function () {')).toBe(true)
    // `prism` is this module, through the plugin below.
    const missing = [...new Set(Object.values(LANG_BY_EXT))].filter(
      lang => Prism.languages[lang] === undefined
    )
    expect(missing).toEqual(['prisma'])
  })

  it('writes classes with a prefix, so none is a class of the page', () => {
    expect(Prism.highlight('const a = 1', Prism.languages['typescript'] ?? {}, 'typescript')).toBe(
      '<span class="prism-token prism-keyword">const</span> a <span class="prism-token prism-operator">=</span> <span class="prism-token prism-number">1</span>'
    )
  })
})

describe('prismPlugin', () => {
  it('gives Vite the module under the bare name `prism`, and no other module', () => {
    const plugin = prismPlugin()
    expect(plugin.resolveId('diff')).toBeUndefined()
    expect(plugin.load('diff')).toBeUndefined()
    const id = plugin.resolveId('prism')
    expect(plugin.load(id ?? '')).toBe(prismModule(prismRoot()))
  })
})
