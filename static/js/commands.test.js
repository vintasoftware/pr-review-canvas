// @ts-check
// @vitest-environment happy-dom
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { PACKAGE_ROOT } from '../../src/server/context.js'
import { ApiError } from './api.js'
import {
  COPY_RESULT_MS,
  WRAP_CODE_KEY,
  clearCommandError,
  codeWrapped,
  errorText,
  runCommand,
  runControl,
  showCommandError,
  toast,
  wireCopyCommands,
  wireWrapCommands,
} from './commands.js'
import { renderMarkdown } from './markdown.js'

describe('runCommand', () => {
  /** @returns {HTMLButtonElement} */
  function button() {
    document.body.innerHTML = '<p><button class="cmd" type="button">export zip</button></p>'
    const el = document.querySelector('button')
    if (!(el instanceof HTMLButtonElement)) {
      throw new Error('no button')
    }
    return el
  }

  it('disables the element, shows the label with an ellipsis while running, and restores it', async () => {
    const el = button()
    /** @type {{ disabled: boolean, text: string | null, busy: string | null } | null} */
    let during = null
    const result = await runCommand(el, async () => {
      during = { disabled: el.disabled, text: el.textContent, busy: el.getAttribute('aria-busy') }
      return 7
    })
    expect(result).toBe(7)
    expect(during).toEqual({ disabled: true, text: 'export zip…', busy: 'true' })
    expect(el.disabled).toBe(false)
    expect(el.textContent).toBe('export zip')
    expect(el.hasAttribute('aria-busy')).toBe(false)
    expect(document.querySelector('.cmd-err')).toBeNull()
  })

  it('shows the failure inline with role=alert and clears it on the next run', async () => {
    const el = button()
    const result = await runCommand(
      el,
      async () => {
        throw new Error('GitHub said no')
      },
      { pendingLabel: 'working…' }
    )
    expect(result).toBeUndefined()
    const err = document.querySelector('.cmd-err')
    expect(err?.textContent).toBe('GitHub said no')
    expect(err?.getAttribute('role')).toBe('alert')
    expect(el.textContent).toBe('export zip')
    await runCommand(el, async () => 'ok')
    expect(document.querySelector('.cmd-err')).toBeNull()
  })

  it("follows the message with the server's hint, which says what to do", async () => {
    document.body.innerHTML = '<button class="cmd">comment</button>'
    const el = document.querySelector('button')
    if (!(el instanceof HTMLElement)) {
      throw new Error('no button')
    }
    await runCommand(el, async () => {
      throw new ApiError(
        { code: 'CANVAS_STALE', message: 'written on another diff', hint: 'delete the draft' },
        409
      )
    })
    expect(document.querySelector('.cmd-err')?.textContent).toBe('written on another diff — delete the draft')
    expect(errorText(new ApiError({ code: 'INTERNAL', message: 'boom' }, 500))).toBe('boom')
  })

  it('handles non-Error throws and non-button elements', async () => {
    document.body.innerHTML = '<a class="cmd">help</a>'
    const el = document.querySelector('a')
    if (!(el instanceof HTMLElement)) {
      throw new Error('no anchor')
    }
    await runCommand(el, async () => {
      throw 'plain string'
    })
    expect(document.querySelector('.cmd-err')?.textContent).toBe('plain string')
    showCommandError(el, 'second')
    expect(document.querySelectorAll('.cmd-err').length).toBe(1)
    expect(document.querySelector('.cmd-err')?.textContent).toBe('second')
    clearCommandError(el)
    expect(document.querySelector('.cmd-err')).toBeNull()
    clearCommandError(el)
  })
})

describe('wireCopyCommands', () => {
  it('copies once per click after the root re-rendered any number of times', async () => {
    const root = document.createElement('div')
    document.body.appendChild(root)
    /** @type {string[]} */
    const written = []
    const copy = async (/** @type {string} */ text) => void written.push(text)
    expect(wireCopyCommands(root, copy)).toBe(true)
    for (let i = 0; i < 3; i++) {
      // Each render replaces the content, as the page does when a canvas appears.
      root.innerHTML = `<p><button class="cmd fill" data-copy="/pr-review-canvas ${i}">copy</button></p>`
      expect(wireCopyCommands(root, copy)).toBe(false)
    }
    const button = root.querySelector('button')
    button?.click()
    await Promise.resolve()
    expect(written).toEqual(['/pr-review-canvas 2'])
    await new Promise(r => setTimeout(r, 0))
    expect(button?.textContent).toBe('copied')
    expect(button?.disabled).toBe(false)
    // Clicks elsewhere copy nothing.
    root.querySelector('p')?.click()
    expect(written).toEqual(['/pr-review-canvas 2'])
  })

  it('shows the clipboard failure next to the button', async () => {
    const root = document.createElement('div')
    document.body.appendChild(root)
    root.innerHTML = '<button data-copy="x">copy</button>'
    wireCopyCommands(root, async () => {
      throw new Error('clipboard is not available')
    })
    root.querySelector('button')?.click()
    await new Promise(r => setTimeout(r, 0))
    expect(root.querySelector('.cmd-err')?.textContent).toBe('clipboard is not available')
  })

  it('shows a code block copy failure after the block commands, not among them', async () => {
    const root = document.createElement('div')
    document.body.appendChild(root)
    root.innerHTML =
      '<div class="codeblock"><pre><code>x</code></pre>' +
      '<div class="cmds"><button class="cmd" data-copy="x">copy</button></div></div>'
    wireCopyCommands(root, async () => {
      throw new Error('clipboard is not available')
    })
    const button = root.querySelector('button')
    button?.click()
    await new Promise(r => setTimeout(r, 0))
    button?.click()
    await new Promise(r => setTimeout(r, 0))
    expect(root.querySelectorAll('.cmd-err').length).toBe(1)
    expect(root.querySelector('.cmds + .cmd-err')?.textContent).toBe('clipboard is not available')
    expect(root.querySelector('.cmds .cmd-err')).toBeNull()
  })

  describe('says how the copy went', () => {
    beforeEach(() => vi.useFakeTimers())
    afterEach(() => {
      vi.clearAllTimers()
      vi.useRealTimers()
    })

    /** @param {(text: string) => Promise<void>} copy */
    const clickCopy = async copy => {
      const root = document.createElement('div')
      root.innerHTML = '<button class="cmd" data-copy="x">copy</button>'
      wireCopyCommands(root, copy)
      const button = /** @type {HTMLButtonElement} */ (root.querySelector('button'))
      button.click()
      await vi.advanceTimersByTimeAsync(0)
      return { root, button }
    }

    it('marks the button copied for a moment and toasts it', async () => {
      const { root, button } = await clickCopy(async () => {})
      expect(button.textContent).toBe('copied')
      expect(button.getAttribute('data-copied')).toBe('copied')
      const box = root.querySelector('.toast')
      expect(box?.textContent).toBe('copied to clipboard')
      expect(box?.classList.contains('failed')).toBe(false)
      vi.advanceTimersByTime(COPY_RESULT_MS)
      expect(button.textContent).toBe('copy')
      expect(button.hasAttribute('data-copied')).toBe(false)
    })

    it('marks the button failed, toasts the failure, and gives the reason beside the button', async () => {
      const { root, button } = await clickCopy(async () => {
        throw new Error('Write permission denied.')
      })
      expect(button.textContent).toBe('failed')
      expect(button.getAttribute('data-copied')).toBe('failed')
      const box = root.querySelector('.toast')
      expect(box?.textContent).toBe('could not copy')
      expect(box?.getAttribute('data-tone')).toBe('failed')
      expect(root.querySelector('.cmd-err')?.textContent).toBe('Write permission denied.')
      vi.advanceTimersByTime(COPY_RESULT_MS)
      expect(button.textContent).toBe('copy')
    })

    it('gives a second click the label copy back, and its own moment', async () => {
      const { button } = await clickCopy(async () => {})
      vi.advanceTimersByTime(COPY_RESULT_MS - 500)
      button.click()
      await vi.advanceTimersByTimeAsync(0)
      expect(button.textContent).toBe('copied')
      vi.advanceTimersByTime(COPY_RESULT_MS - 1)
      expect(button.textContent).toBe('copied')
      vi.advanceTimersByTime(1)
      expect(button.textContent).toBe('copy')
    })
  })
})

describe('wireWrapCommands', () => {
  const BLOCK =
    '<div class="codeblock"><pre><code>a long line</code></pre>' +
    '<div class="cmds"><button class="cmd" data-wrap aria-pressed="false">wrap</button>' +
    '<button class="cmd" data-copy="a long line">copy</button></div></div>'

  /** @returns {Storage} a browser store held in memory */
  function memoryStorage() {
    const items = new Map()
    return /** @type {Storage} */ (
      /** @type {unknown} */ ({
        getItem: (/** @type {string} */ key) => items.get(key) ?? null,
        setItem: (/** @type {string} */ key, /** @type {string} */ value) => void items.set(key, value),
      })
    )
  }

  /** @param {Storage | null} storage */
  function wiredRoot(storage) {
    const root = document.createElement('div')
    document.body.appendChild(root)
    expect(wireWrapCommands(root, storage)).toBe(true)
    return root
  }

  /**
   * @param {ParentNode} root
   * @param {string} selector
   */
  function click(root, selector) {
    const el = root.querySelector(selector)
    if (!(el instanceof HTMLElement)) throw new Error(`no ${selector}`)
    el.click()
  }

  /** @param {ParentNode} root */
  const pressed = root =>
    Array.from(root.querySelectorAll('[data-wrap]'), b => b.getAttribute('aria-pressed'))

  afterEach(() => {
    document.documentElement.removeAttribute('data-wrap-code')
    document.body.innerHTML = ''
  })

  it('wraps every code block for one click, once per click after any number of renders', () => {
    const storage = memoryStorage()
    const root = wiredRoot(storage)
    expect(codeWrapped()).toBe(false)
    for (let i = 0; i < 3; i++) {
      root.innerHTML = BLOCK + BLOCK
      expect(wireWrapCommands(root, storage)).toBe(false)
    }
    const [first, second] = root.querySelectorAll('.codeblock button[data-wrap]')
    if (!(first instanceof HTMLButtonElement) || !(second instanceof HTMLButtonElement)) {
      throw new Error('no wrap buttons')
    }
    first.click()
    expect(codeWrapped()).toBe(true)
    expect(pressed(root)).toEqual(['true', 'true'])
    expect(storage.getItem(WRAP_CODE_KEY)).toBe('on')
    second.click()
    expect(codeWrapped()).toBe(false)
    expect(pressed(root)).toEqual(['false', 'false'])
    expect(storage.getItem(WRAP_CODE_KEY)).toBe('off')
  })

  it('keeps the choice for the next page load and for code blocks drawn again later', () => {
    const storage = memoryStorage()
    const root = wiredRoot(storage)
    root.innerHTML = renderMarkdown('```\na long line\n```')
    click(root, 'button[data-wrap]')
    // A new page starts with no attribute and reads the kept choice.
    document.documentElement.removeAttribute('data-wrap-code')
    const next = wiredRoot(storage)
    expect(codeWrapped()).toBe(true)
    // As a streamed chat answer does, each part draws the whole answer again.
    for (const text of ['```\na lo', '```\na long line\n```']) {
      next.innerHTML = renderMarkdown(text)
      expect(pressed(next)).toEqual(['true'])
    }
  })

  it('works for the visit when the browser refuses to keep the choice', () => {
    const refuse = () => {
      throw new Error('SecurityError')
    }
    const storage = /** @type {Storage} */ (/** @type {unknown} */ ({ getItem: refuse, setItem: refuse }))
    const root = wiredRoot(storage)
    expect(codeWrapped()).toBe(false)
    root.innerHTML = BLOCK
    click(root, 'button[data-wrap]')
    expect(codeWrapped()).toBe(true)
    expect(pressed(root)).toEqual(['true'])
  })

  it('does nothing for a click elsewhere or a wrap button outside a code block', () => {
    const root = wiredRoot(null)
    root.innerHTML = `${BLOCK}<button data-wrap aria-pressed="false">wrap</button>`
    root.querySelector('pre')?.click()
    click(root, ':scope > button[data-wrap]')
    expect(codeWrapped()).toBe(false)
    expect(root.querySelector('[aria-pressed="true"]')).toBeNull()
  })
})

describe('runControl', () => {
  it('keeps the label of a checkbox, marks it busy, and gives it back afterwards', async () => {
    document.body.innerHTML = '<label class="chk"><input type="checkbox"> reviewed</label>'
    const label = document.querySelector('label')
    const box = document.querySelector('input')
    if (!(label instanceof HTMLElement && box instanceof HTMLInputElement)) {
      throw new Error('no control')
    }
    /** @type {{ busy: string | null, disabled: boolean, text: string } | null} */
    let during = null
    const result = await runControl(label, async () => {
      during = {
        busy: label.getAttribute('aria-busy'),
        disabled: box.disabled,
        text: label.textContent ?? '',
      }
      return 'ok'
    })
    expect(result).toBe('ok')
    expect(during).toEqual({ busy: 'true', disabled: true, text: ' reviewed' })
    expect(label.querySelector('input')).toBe(box)
    expect(box.disabled).toBe(false)
    expect(label.hasAttribute('aria-busy')).toBe(false)
  })

  it('shows a thrown value that is not an Error as text', async () => {
    document.body.innerHTML = '<p><input type="checkbox" id="c"></p>'
    const box = document.querySelector('#c')
    if (!(box instanceof HTMLInputElement)) {
      throw new Error('no control')
    }
    await runControl(box, () => Promise.reject('plain string'))
    expect(document.querySelector('.cmd-err')?.textContent).toBe('plain string')
  })

  it('shows the failure next to the control and re-enables it', async () => {
    document.body.innerHTML = '<p><input type="checkbox" id="b"></p>'
    const box = document.querySelector('#b')
    if (!(box instanceof HTMLInputElement)) {
      throw new Error('no control')
    }
    expect(
      await runControl(box, async () => {
        throw new Error('offline')
      })
    ).toBeUndefined()
    expect(document.querySelector('.cmd-err')?.textContent).toBe('offline')
    expect(box.disabled).toBe(false)
  })
})

describe('toast', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => {
    vi.clearAllTimers()
    vi.useRealTimers()
  })

  it('clears the dismissal notification after five seconds', () => {
    const root = document.createElement('div')
    const box = toast(root, 'attention point dismissed')

    vi.advanceTimersByTime(4999)
    expect(box.textContent).toBe('attention point dismissed')
    vi.advanceTimersByTime(1)
    expect(box.textContent).toBe('')
  })

  it('gives a replacement notification its own five seconds', () => {
    const root = document.createElement('div')
    const box = toast(root, 'attention point dismissed')
    vi.advanceTimersByTime(3000)
    toast(root, 'attention point restored')

    vi.advanceTimersByTime(2000)
    expect(box.textContent).toBe('attention point restored')
    vi.advanceTimersByTime(3000)
    expect(box.textContent).toBe('')
  })

  it('draws each message in its own tone, done by default', () => {
    const root = document.createElement('div')
    expect(toast(root, 'could not copy', { tone: 'failed' }).getAttribute('data-tone')).toBe('failed')
    expect(toast(root, 'copied to clipboard').getAttribute('data-tone')).toBe('done')
    expect(toast(root, 'the AI Chat pane is off', { tone: 'note' }).getAttribute('data-tone')).toBe('note')
  })

  it('stays up while the pointer is on it, and counts five seconds again once it leaves', () => {
    const root = document.createElement('div')
    const box = toast(root, 'attention point added to your review')
    vi.advanceTimersByTime(4000)
    box.dispatchEvent(new Event('pointerenter'))
    vi.advanceTimersByTime(20000)
    expect(box.textContent).toBe('attention point added to your review')
    box.dispatchEvent(new Event('pointerleave'))
    vi.advanceTimersByTime(4999)
    expect(box.textContent).toBe('attention point added to your review')
    vi.advanceTimersByTime(1)
    expect(box.textContent).toBe('')
  })

  it('clears on a click', () => {
    const root = document.createElement('div')
    const box = toast(root, 'attention point added to your review')
    box.dispatchEvent(new MouseEvent('click'))
    expect(box.textContent).toBe('')
  })

  it('keeps the page region apart from the region of a dialog inside the page', () => {
    const root = document.createElement('div')
    root.innerHTML = '<dialog open></dialog>'
    const dialog = /** @type {HTMLElement} */ (root.querySelector('dialog'))
    const inDialog = toast(dialog, 'copied to clipboard')
    const onPage = toast(root, 'comment posted to github')
    expect(onPage).not.toBe(inDialog)
    expect(onPage.parentElement).toBe(root)
    expect(inDialog.textContent).toBe('copied to clipboard')
  })

  it('reuses one live region', () => {
    document.body.innerHTML = '<div id="root"></div>'
    const root = document.querySelector('#root')
    if (!(root instanceof HTMLElement)) {
      throw new Error('no root')
    }
    expect(toast(root, 'one').getAttribute('aria-live')).toBe('polite')
    expect(toast(root, 'two').textContent).toBe('two')
    expect(root.querySelectorAll('.toast').length).toBe(1)
  })
})

// showCopyResult puts the word `copy` back after a result, so every copy button must carry it.
it('labels every rendered copy button copy', async () => {
  const dir = path.join(PACKAGE_ROOT, 'static/js')
  const sources = (await readdir(dir)).filter(f => f.endsWith('.js') && !f.endsWith('.test.js'))
  /** @type {string[]} */
  const labels = []
  for (const file of sources) {
    const text = await readFile(path.join(dir, file), 'utf8')
    for (const m of text.matchAll(/data-copy="[^"]*"[^>]*>([^<]*)</g)) {
      labels.push(`${file}: ${m[1]}`)
    }
  }
  expect(labels.length).toBeGreaterThan(5)
  expect(labels.filter(l => !l.endsWith(': copy'))).toEqual([])
})
