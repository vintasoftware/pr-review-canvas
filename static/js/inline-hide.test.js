// @ts-check
// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import {
  DEFAULT_HIDDEN_ITEM_CLICK,
  DEFAULT_INLINE_KINDS,
  getInlineHide,
  HIDE_ATTR,
  inlineHideHintHtml,
  inlineHideSwitchHtml,
  inlineHideHint,
  isHiddenItemClick,
  isHiddenRow,
  isInlineKind,
  itemRowSelector,
  setInlineHide,
  SHOWN_ATTR,
  showRow,
} from './inline-hide.js'
import { cssEscape } from './anchors.js'

/** @typedef {import('./inline-hide.js').InlineHide} InlineHide */

/** @type {InlineHide} */
const ON = { hideInline: true, hideInlineKinds: DEFAULT_INLINE_KINDS, hiddenItemClick: 'reveal' }
/** @type {InlineHide} */
const OFF = { ...ON, hideInline: false }

const html = document.documentElement

/** A page with the switch's control and a diff of one code row and one row of each inline kind. */
function page() {
  const el = document.createElement('div')
  el.innerHTML =
    inlineHideSwitchHtml(getInlineHide()) +
    inlineHideHintHtml(getInlineHide()) +
    '<table><tbody>' +
    '<tr id="L-a-new-1" class="ann"><td class="ln">1</td></tr>' +
    '<tr class="annot ann" data-decoration="note"><td>note</td></tr>' +
    '<tr class="ifind check" data-point="p1"><td>point</td></tr>' +
    '<tr class="thread" data-thread="7"><td>thread</td></tr>' +
    '<tr class="pending-row" data-pending-id="d1"><td>draft</td></tr>' +
    '<tr class="composer" data-decoration="composer"><td>box</td></tr>' +
    '</tbody></table>'
  document.body.append(el)
  return el
}

/** @param {Element} root @param {string} selector */
function the(root, selector) {
  const el = root.querySelector(selector)
  if (el === null) throw new Error(`no ${selector}`)
  return el
}

afterEach(() => {
  setInlineHide(OFF, document.body)
  document.body.innerHTML = ''
})

describe('inline switch values', () => {
  it('hides every kind by default and shows only the item gone to', () => {
    expect(DEFAULT_INLINE_KINDS).toEqual(['points', 'comments', 'pending', 'annotations'])
    expect(DEFAULT_HIDDEN_ITEM_CLICK).toBe('reveal')
    expect(isInlineKind('pending')).toBe(true)
    expect(isInlineKind('tags')).toBe(false)
    expect(isInlineKind(3)).toBe(false)
    expect(isHiddenItemClick('show-all')).toBe(true)
    expect(isHiddenItemClick('open')).toBe(false)
  })
})

describe('setInlineHide', () => {
  it('names the kinds it hides on <html> in a fixed order, and removes the name when off', () => {
    const el = page()
    setInlineHide({ ...ON, hideInlineKinds: ['annotations', 'points'] }, el)
    expect(html.getAttribute(HIDE_ATTR)).toBe('points annotations')
    expect(getInlineHide().hideInlineKinds).toEqual(['points', 'annotations'])
    setInlineHide(OFF, el)
    expect(html.hasAttribute(HIDE_ATTR)).toBe(false)
  })

  it('keeps a copy, so a caller changing its own list later changes nothing', () => {
    /** @type {import('./inline-hide.js').InlineKind[]} */
    const kinds = ['points']
    setInlineHide({ ...ON, hideInlineKinds: kinds }, document.body)
    kinds.push('pending')
    expect(getInlineHide().hideInlineKinds).toEqual(['points'])
  })

  it('makes the switch and its hint follow, however the switch changed', () => {
    const el = page()
    setInlineHide(ON, el)
    expect(the(el, '#inline-toggle').getAttribute('aria-checked')).toBe('true')
    expect(the(el, '#inline-toggle').textContent).toBe('Hide comments')
    expect(the(el, '.inline-hint').textContent).toMatch(/hidden/)
    setInlineHide(OFF, el)
    expect(the(el, '#inline-toggle').getAttribute('aria-checked')).toBe('false')
    expect(the(el, '.inline-hint').textContent).toBe('')
  })

  it('puts the rows shown one at a time back under the rule when what shows changes', () => {
    const el = page()
    setInlineHide(ON, el)
    showRow(the(el, 'tr.ifind'))
    setInlineHide(OFF, el)
    setInlineHide(ON, el)
    expect(isHiddenRow(the(el, 'tr.ifind'), html)).toBe(true)
  })

  it('keeps the rows shown one at a time when a save changes nothing that shows', () => {
    const el = page()
    setInlineHide(ON, el)
    showRow(the(el, 'tr.ifind'))
    setInlineHide({ ...ON, hiddenItemClick: 'show-all' }, el)
    expect(isHiddenRow(the(el, 'tr.ifind'), html)).toBe(false)
  })

  it('leaves the resolved points the reader opened alone', () => {
    const el = page()
    const card = document.createElement('li')
    card.className = 'finding is-resolved'
    card.setAttribute('data-revealed', '')
    el.append(card)
    setInlineHide(ON, el)
    setInlineHide(OFF, el)
    expect(card.hasAttribute('data-revealed')).toBe(true)
  })

  it('keeps every row in the page, so turning it off brings back the same items', () => {
    const el = page()
    const before = the(el, 'tbody').innerHTML
    setInlineHide(ON, el)
    setInlineHide(OFF, el)
    expect(the(el, 'tbody').innerHTML).toBe(before)
  })
})

describe('isHiddenRow and showRow', () => {
  it('hides the rows of the kinds chosen and never a code row or a composer', () => {
    const el = page()
    setInlineHide({ ...ON, hideInlineKinds: ['points', 'pending'] }, el)
    expect(isHiddenRow(the(el, 'tr.ifind'), html)).toBe(true)
    expect(isHiddenRow(the(el, 'tr.pending-row'), html)).toBe(true)
    expect(isHiddenRow(the(el, 'tr.thread'), html)).toBe(false)
    expect(isHiddenRow(the(el, 'tr.annot'), html)).toBe(false)
    expect(isHiddenRow(the(el, 'tr.composer'), html)).toBe(false)
    expect(isHiddenRow(the(el, '#L-a-new-1'), html)).toBe(false)
  })

  it('hides nothing while off', () => {
    const el = page()
    expect(isHiddenRow(the(el, 'tr.ifind'), html)).toBe(false)
  })

  it('shows one hidden row and leaves the others hidden', () => {
    const el = page()
    setInlineHide(ON, el)
    showRow(the(el, 'tr.ifind'))
    expect(the(el, 'tr.ifind').hasAttribute(SHOWN_ATTR)).toBe(true)
    expect(isHiddenRow(the(el, 'tr.ifind'), html)).toBe(false)
    expect(isHiddenRow(the(el, 'tr.thread'), html)).toBe(true)
  })
})

describe('itemRowSelector', () => {
  it.each([
    ['points', 'p:1', '<tr class="ifind" data-point="p:1">'],
    ['pending', 'd.1', '<tr class="pending-row" data-pending-id="d.1">'],
  ])('finds the %s row a link goes to, and only that row', (kind, id, row) => {
    const table = document.createElement('table')
    table.innerHTML = `<tbody>${row}</tbody><tbody><tr class="${kind === 'points' ? 'thread' : 'ifind'}" data-point="${id}" data-pending-id="${id}"></tr></tbody>`
    const found = table.querySelectorAll(
      itemRowSelector(/** @type {'points' | 'pending'} */ (kind), cssEscape(id))
    )
    expect(found).toHaveLength(1)
    expect(found[0]?.closest('tbody')).toBe(table.tBodies[0])
  })
})

describe('the hint', () => {
  it('says what is hidden and where each kind can still be found', () => {
    expect(inlineHideHint(OFF)).toBe('')
    expect(inlineHideHint(ON)).toBe(
      'points, comments, drafts and annotations hidden · points stay in the summary, drafts in the review panel'
    )
    expect(inlineHideHint({ ...ON, hideInlineKinds: ['comments'] })).toBe('comments hidden')
    expect(inlineHideHint({ ...ON, hideInlineKinds: ['pending', 'points'] })).toBe(
      'points and drafts hidden · points stay in the summary, drafts in the review panel'
    )
  })

  it('is a switch, checked while on', () => {
    expect(inlineHideSwitchHtml(ON)).toContain('role="switch"')
    expect(inlineHideSwitchHtml(ON)).toContain('aria-checked="true"')
    expect(inlineHideSwitchHtml(OFF)).toContain('aria-checked="false"')
  })
})
