// @ts-check
// @vitest-environment happy-dom
import { cssEscape, findRow, keyFromPath, nearestRow } from './anchors.js'
import { followLink } from './deep-link.js'
import { wireCardReveal } from './layers.js'

function table() {
  document.body.innerHTML = `
    <section id="layer-auth"></section>
    <article class="file" id="file-src_app_ts" data-key="src_app_ts" data-path="src/app.ts"><div class="file-body" hidden>
    <table class="diff" id="hunk-src_app_ts-1" data-key="src_app_ts"><tbody>
      <tr id="L-src_app_ts-new-1" data-old="1" class="ctx"></tr>
      <tr id="L-src_app_ts-old-2" class="del"></tr>
      <tr id="L-src_app_ts-new-2" class="add folded noise"></tr>
      <tr id="L-src_app_ts-new-3" class="add"></tr>
      <tr id="L-src_app_ts-new-8" class="add"></tr>
    </tbody></table></div></article>`
}

describe('findRow and nearestRow', () => {
  beforeEach(table)

  it('finds new-side rows by id and old-side context rows by data-old', () => {
    expect(findRow(document, 'src_app_ts', 'new', 3)?.id).toBe('L-src_app_ts-new-3')
    expect(findRow(document, 'src_app_ts', 'old', 2)?.id).toBe('L-src_app_ts-old-2')
    expect(findRow(document, 'src_app_ts', 'old', 1)?.id).toBe('L-src_app_ts-new-1')
    expect(findRow(document, 'src_app_ts', 'new', 99)).toBeNull()
    expect(findRow(document, 'other', 'old', 1)).toBeNull()
  })

  it('skips folded rows and reports approximate hits', () => {
    expect(nearestRow(document, 'src_app_ts', 'new', 3)).toEqual({
      row: findRow(document, 'src_app_ts', 'new', 3),
      approx: false,
    })
    expect(nearestRow(document, 'src_app_ts', 'new', 2)).toEqual({
      row: findRow(document, 'src_app_ts', 'new', 1),
      approx: true,
    })
    expect(nearestRow(document, 'src_app_ts', 'new', 6)).toEqual({
      row: findRow(document, 'src_app_ts', 'new', 8),
      approx: true,
    })
    expect(nearestRow(document, 'src_app_ts', 'new', 200, 5)).toBeNull()
    expect(nearestRow(document, 'src_app_ts', 'old', 1)?.approx).toBe(false)
    expect(nearestRow(document, 'other', 'new', 1, 3)).toBeNull()
  })
})

describe('followLink', () => {
  beforeEach(table)

  it('asks a card that has not drawn its diff to draw it, then jumps into it', () => {
    document.body.innerHTML =
      '<pr-file><article class="file" id="file-src_late_ts" data-key="src_late_ts" data-path="src/late.ts"><div class="file-body"></div></article></pr-file>'
    const host = document.querySelector('pr-file')
    let drawn = 0
    // The page's `pr-file` draws its own diff; the test element answers the same call.
    Object.assign(host ?? {}, {
      renderNow: () => {
        drawn += 1
        const body = host?.querySelector('.file-body')
        if (body) {
          body.innerHTML = '<table class="diff" id="hunk-src_late_ts-1" data-key="src_late_ts"></table>'
        }
        return true
      },
    })
    expect(followLink('#hunk:src/late.ts#1')).toBe(true)
    expect(drawn).toBe(1)
  })

  it('jumps without a card element, and to a target that never appears', () => {
    document.body.innerHTML =
      '<article class="file" id="file-src_bare_ts" data-key="src_bare_ts" data-path="src/bare.ts"></article>'
    expect(followLink('#file:src/bare.ts')).toBe(true)
    expect(followLink('#hunk:src/bare.ts#2')).toBe(false)
  })

  it('scrolls to and flashes the link target, opening a collapsed card', () => {
    const stop = wireCardReveal(document.body)
    expect(followLink('#line:src/app.ts:3')).toBe(true)
    const row = findRow(document, 'src_app_ts', 'new', 3)
    expect(row?.classList.contains('is-target')).toBe(true)
    expect(document.querySelector('.file-body')?.hasAttribute('hidden')).toBe(false)
    expect(followLink('#layer:auth')).toBe(true)
    expect(followLink('#hunk:src/app.ts#1')).toBe(true)
    expect(followLink('#file:src/app.ts')).toBe(true)
    stop()
  })

  it('opens the details under a layer that reveal-code reaches, not those of the overview', () => {
    document.body.innerHTML =
      '<section id="overview"><details id="desc"></details></section>' +
      '<pr-layer><section id="layer-other"><details id="other"></details></section></pr-layer>'
    const stop = wireCardReveal(document.body)
    for (const id of ['overview', 'layer-other']) {
      document.getElementById(id)?.dispatchEvent(new Event('reveal-code', { bubbles: true }))
    }
    expect(document.querySelector('#desc')?.hasAttribute('open')).toBe(false)
    expect(document.querySelector('#other')?.hasAttribute('open')).toBe(true)
    stop()
  })

  it('returns false for unknown targets and malformed links', () => {
    expect(followLink('#hunk:src/app.ts#9')).toBe(false)
    expect(followLink('#nope')).toBe(false)
  })
})

describe('keyFromPath', () => {
  it('tells apart two paths that sanitize alike, also when one has no card on the page', () => {
    document.body.innerHTML = `
      <article class="file" id="file-src_a_b_ts" data-path="src/a_b.ts" data-key="src_a_b_ts"></article>
      <article class="file" id="file-src_c_d_ts_2" data-path="src/c_d.ts" data-key="src_c_d_ts_2"></article>
      <article class="file" id="file-foo_bar" data-path="foo-bar" data-key="foo_bar"></article>`
    expect(keyFromPath('src/a_b.ts')).toBe('src_a_b_ts')
    expect(keyFromPath('src/c_d.ts')).toBe('src_c_d_ts_2')
    expect(keyFromPath('src/c-d.ts')).toBe('src_c_d_ts')
    // Its key is the other file's, so a link to it goes nowhere rather than there, also when the
    // missing path already equals its sanitized key.
    expect(keyFromPath('src/a-b.ts')).toBeNull()
    expect(keyFromPath('foo_bar')).toBeNull()
    expect(followLink('#file:src/a-b.ts')).toBe(false)
    expect(followLink('#file:foo_bar')).toBe(false)
    expect(followLink('#file:src/a_b.ts')).toBe(true)
    expect(followLink('#file:foo-bar')).toBe(true)
  })
})

describe('helpers', () => {
  it('sanitizes keys and escapes css identifiers with or without CSS.escape', () => {
    expect(keyFromPath('a/b.ts')).toBe('a_b_ts')
    expect(cssEscape('L-a_b-new-1')).toBe('L-a_b-new-1')
    const saved = globalThis.CSS
    vi.stubGlobal('CSS', undefined)
    expect(cssEscape('a.b#c')).toBe('a\\.b\\#c')
    vi.stubGlobal('CSS', saved)
  })
})
