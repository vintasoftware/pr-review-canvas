// @ts-check
// A landmark's scene and micro-world are generated HTML, so they run in a frame with no origin: they
// cannot read the page, the artifact's database, or the reader's claude.ai session. The frame's own
// policy also shuts the network, which the artifact's alone would leave open to a few script hosts.

const POLICY =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:"

/**
 * The heads of the kit's `edge` arrows, by the color of their line: scene.css points at each. Not every
 * browser lets a marker take its path's color, so each color has a head of its own.
 */
const ARROWHEADS = ['edge', 'good-line', 'bad-line', 'warn-line', 'blue-line', 'purple-line']
  .map(
    color =>
      `<marker id="kit-${color}" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="5.4" markerHeight="5.4" orient="auto"><path d="M0 .6 9.4 5 0 9.4 2.2 5z" style="fill:var(--${color})"/></marker>`
  )
  .join('')

/**
 * The document a scene is drawn in: the kit's styles and the runtime, inline, then the scene. The kit's
 * arrowheads come last, so a scene that asks for its `svg` finds its own.
 * @param {{ scene: string, kit: string, runtime: string, theme: string }} parts
 */
export function sceneDocument({ scene, kit, runtime, theme }) {
  return `<!doctype html><html lang="en" data-theme="${theme}"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${POLICY}"><title>scene</title>
<style>${kit}</style><script>${runtime}</script></head>
<body><main class="scene-root"><div class="scene-fit">${scene}</div></main>
<svg aria-hidden="true" style="position:absolute;width:0;height:0"><defs>${ARROWHEADS}</defs></svg></body></html>`
}

/**
 * Draws a scene or a micro-world into `host`. A scene is watched, so its frame is inert and the
 * tour's keys keep working; a micro-world takes the reader's input.
 * @param {HTMLElement} host
 * @param {{ scene: string, kit: string, runtime: string, theme: string, micro: boolean, title: string }} opts
 */
export function mountFrame(host, opts) {
  const frame = document.createElement('iframe')
  frame.setAttribute('sandbox', 'allow-scripts')
  frame.title = opts.title
  if (!opts.micro) frame.setAttribute('inert', '')
  frame.srcdoc = sceneDocument(opts)
  host.replaceChildren(frame)
}

/** @returns {HTMLIFrameElement[]} */
function frames() {
  return [...document.querySelectorAll('iframe')]
}

/** Sizes each frame to the height its runtime reports. */
export function listenToFrames() {
  window.addEventListener('message', event => {
    const frame = frames().find(f => f.contentWindow === event.source)
    const height = Number(event.data?.scene === 'size' ? event.data.height : Number.NaN)
    if (frame !== undefined && Number.isFinite(height)) {
      frame.style.height = `${Math.max(24, Math.min(4000, Math.ceil(height)))}px`
    }
  })
}

/** @param {string} theme `light`, `dark`, or `auto` */
export function tellFramesTheme(theme) {
  for (const frame of frames()) frame.contentWindow?.postMessage({ scene: 'theme', theme }, '*')
}
