// Tests and their child processes must not inherit the hook's repository pointers.
import { REPO_ENV_VARS } from './src/git/environment.mjs'

for (const name of REPO_ENV_VARS) {
  delete process.env[name]
}

// Test-only shim for the happy-dom environment.
//
// DOMPurify 3.4.14 reads element names through a getter it copies from `Node.prototype` at import
// time, so an element cannot spoof its own `nodeName`. happy-dom defines `nodeName` on
// `Node.prototype` as a base getter that returns '' and overrides it on each subclass, so DOMPurify
// sees every element as nameless and strips it. Browsers put the real getter on `Node.prototype`,
// so only tests need this. The shim makes the base getter call the nearest subclass getter.
if (typeof Node !== 'undefined') {
  const base = Object.getOwnPropertyDescriptor(Node.prototype, 'nodeName')
  if (base?.get) {
    const baseGet = base.get
    Object.defineProperty(Node.prototype, 'nodeName', {
      configurable: true,
      get(this: Node) {
        let proto: object | null = Object.getPrototypeOf(this)
        while (proto !== null && proto !== Node.prototype) {
          const own = Object.getOwnPropertyDescriptor(proto, 'nodeName')
          if (own?.get) {
            return own.get.call(this)
          }
          proto = Object.getPrototypeOf(proto)
        }
        return baseGet.call(this)
      },
    })
  }
}

// Non-isolated browser-module tests share one worker across files, so reset module-level browser
// state and document globals between files.
if (typeof document !== 'undefined') {
  const [
    { setApiBase },
    { setChatEnabled },
    { DEFAULT_DIFF_LAYOUT, setChosenDiffLayout, setDrawnDiffLayout },
    { DEFAULT_FOLD_LEVEL },
    { setHost, setViewer },
    { DEFAULT_HIDDEN_ITEM_CLICK, DEFAULT_INLINE_KINDS, setInlineHide },
    { setCardRenderedHook, setFoldLevel, setRenderContext, setStartCollapsed },
    { setMentionCanvas },
    { setSelfReview },
    { setAuthorSignOffReason },
  ] = await Promise.all([
    import('./static/js/api.js'),
    import('./static/js/ask.js'),
    import('./static/js/diff-layouts.js'),
    import('./static/js/fold-levels.js'),
    import('./static/js/host.js'),
    import('./static/js/inline-hide.js'),
    import('./static/js/layers.js'),
    import('./static/js/points.js'),
    import('./static/js/self-review.js'),
    import('./static/js/signoff.js'),
  ])
  afterAll(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
    setApiBase('/')
    setChatEnabled(false)
    setChosenDiffLayout(DEFAULT_DIFF_LAYOUT)
    setDrawnDiffLayout(DEFAULT_DIFF_LAYOUT)
    setHost(undefined)
    setViewer(false)
    setRenderContext(null)
    setCardRenderedHook(null)
    setStartCollapsed(false)
    setFoldLevel(document, DEFAULT_FOLD_LEVEL)
    setInlineHide(
      {
        hideInline: false,
        hideInlineKinds: DEFAULT_INLINE_KINDS,
        hiddenItemClick: DEFAULT_HIDDEN_ITEM_CLICK,
      },
      document.documentElement
    )
    setMentionCanvas(true)
    setSelfReview(false, {}, true)
    setAuthorSignOffReason(null)
    document.body.innerHTML = ''
    document.documentElement.className = ''
    for (const key of Object.keys(document.documentElement.dataset)) {
      delete document.documentElement.dataset[key]
    }
    localStorage.clear()
    sessionStorage.clear()
    const happyDom = (
      window as unknown as { happyDOM?: { setViewport: (v: { width: number; height: number }) => void } }
    ).happyDOM
    happyDom?.setViewport({ width: 1024, height: 768 })
    window.innerWidth = 1024
    window.innerHeight = 768
    window.history.replaceState(null, '', '/')
  })
}
