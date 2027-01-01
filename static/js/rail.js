// @ts-check
// The rail: the overview, the layers with their progress and size, and the Other layer; in the
// one-point view, the attention points under their layers; in the Files index, the changed files as
// a folder tree. A switch at the head of the rail's group moves between them. It reads the diff's
// sizes and files from the render context `layers.js` keeps.
/** @typedef {import('./contract-types.js').Layer} Layer */
/** @typedef {import('./contract-types.js').PrState} PrState */
/** @typedef {import('./contract-types.js').ReviewArtifact} ReviewArtifact */
import { cssEscape } from './anchors.js'
import { diffstatHtml, layerChanges } from './diffstat.js'
import { CHEVRON_ICON, esc } from './dom.js'
import { changedFiles, fileReviewed, fileTree } from './file-tree.js'
import { titleHtml, titleText } from './markdown.js'
import { layerAnchorId } from './keys.js'
import { fileCount, getRenderContext } from './layers.js'
import { levelIconHtml, LEVELS } from './point-level.js'
import { stopsOf } from './point-steps.js'
import { openPoints, pointStatus } from './points.js'
import { filesReviewed, layerProgress } from './progress.js'

/**
 * Stripe color for a layer position (cycles through the six bands).
 * @param {number} index
 */
export function dotColor(index) {
  return `var(--s${(index % 6) + 1})`
}

/**
 * What the rail lists, each as its switch names it: the one-point view's attention points, the
 * layers, or the Files index.
 */
const RAIL_LISTS = /** @type {const} */ ({ points: 'Attention points', layers: 'Layers', files: 'Files' })
/** @typedef {keyof typeof RAIL_LISTS} RailList */

/**
 * @param {string | null} value
 * @returns {value is RailList}
 */
function isRailList(value) {
  return value !== null && Object.hasOwn(RAIL_LISTS, value)
}

/**
 * The switch at the head of the rail: the one-point view's attention points, offered on a page that
 * reads by them, for a canvas with points; the layers, in the layer view **Show layers** chooses; and
 * the changed files, an index into those layers. The one shown is pressed.
 * @param {RailList} shown
 * @param {boolean} points whether the switch offers the attention points
 */
function railViewSwitchHtml(shown, points) {
  const buttons = /** @type {Array<[RailList, string]>} */ (Object.entries(RAIL_LISTS))
    .filter(([list]) => points || list !== 'points')
    .map(
      ([list, label]) =>
        `<button type="button" data-act="layer-view" data-view="${list}" aria-pressed="${list === shown}">${label}</button>`
    )
    .join('')
  return `<div class="rail-view" role="group" aria-label="Read by">${buttons}</div>`
}

/**
 * The icon of each status, a page with a sign on it, as GitHub draws them: `+` added, a dot
 * modified, `−` deleted, an arrow renamed, and `01` for a binary file. Its color is in the CSS.
 */
const PAGE = 'M3.5 1.75h5.75l3.25 3.25v9.25h-9z'
const STATUS_ICONS = /** @type {const} */ ({
  added: `<path d="${PAGE}"/><path d="M8 6.5v5M5.5 9h5"/>`,
  modified: `<path d="${PAGE}"/><circle cx="8" cy="9" r="1.6"/>`,
  deleted: `<path d="${PAGE}"/><path d="M5.5 9h5"/>`,
  renamed: `<path d="${PAGE}"/><path d="M5 9h5.5M8.5 7l2 2-2 2"/>`,
  binary: `<path d="${PAGE}"/><path d="M5.5 7h1.5v4H5.5zM10 7v4"/>`,
})

/**
 * The open points of a file as one icon, the level that asks most of the reader, named with their
 * count.
 * @param {ReadonlyArray<import('./contract-types.js').Point>} points
 */
function filePointsHtml(points) {
  const level = LEVELS.find(l => points.some(p => p.level === l))
  return level === undefined
    ? ''
    : levelIconHtml(level, `${points.length} open attention ${points.length === 1 ? 'point' : 'points'}`)
}

/**
 * A file's path as the row shows it, on one line: the name alone in the tree, under its folders;
 * the whole path in the narrow list, cut at the front so the name shows first, the folders it
 * shares with the file before grayed out. The folders stay in the link for a screen reader either
 * way, isolated so the narrow list can cut them from the front.
 * @param {string} path
 * @param {{ same: string, rest: string }} dirs
 * @param {string} tip the tooltip's attribute
 */
function filePathHtml(path, dirs, tip) {
  const same = dirs.same === '' ? '' : `<span class="same">${esc(dirs.same)}</span>`
  const folders = `${same}${esc(dirs.rest)}`
  return `<span class="fp"${tip}>${folders === '' ? '' : `<span class="dirs"><bdi>${folders}</bdi></span>`}${fileNameHtml(path.slice(path.lastIndexOf('/') + 1))}</span>`
}

/** The longest ending of a file name that always shows. */
const NAME_TAIL = 12

/**
 * A file's name, cut in the middle when it is too long for its line: its ending always shows, so
 * the extension and what tells `a.test.ts` from `a.ts` stay in sight, and the start takes the
 * `…`. The ending is the longest one of at most `NAME_TAIL` characters that starts at a dot, not
 * counting a dot that starts the name; a name with none is cut at its end.
 * @param {string} name
 */
export function fileNameHtml(name) {
  let cut = -1
  for (let dot = name.indexOf('.', 1); dot !== -1; dot = name.indexOf('.', dot + 1)) {
    if (name.length - dot <= NAME_TAIL) {
      cut = dot
      break
    }
  }
  const head = `<span class="bh">${esc(cut === -1 ? name : name.slice(0, cut))}</span>`
  return `<span class="base">${head}${cut === -1 ? '' : `<span class="bt">${esc(name.slice(cut))}</span>`}</span>`
}

/**
 * A folder's button, which folds the list of the files and folders under it in the tree, named by
 * the folder, its whole path in the tooltip.
 * @param {{ label: string, path: string }} row
 * @param {boolean} open
 * @param {string} listId
 */
function folderHtml(row, open, listId) {
  return `<button type="button" class="dn" data-act="fold-dir" data-dir="${esc(row.path)}" aria-expanded="${open}" aria-controls="${listId}" title="${esc(row.path)}">${CHEVRON_ICON}<span class="dl">${esc(row.label)}</span></button>`
}

/**
 * The rail's Files index: the changed files as a folder tree. Each file shows its status, goes to
 * its first card through its `#file:` link, and carries a mark per layer that holds a part of it,
 * in the layer's stripe color, filled once that part is reviewed, which goes to that part. The mark
 * of the part being read is the current one, which marks its row and its file. Tab passes over the
 * first mark, which goes where the file does. A file the diff changes without a chunk, such as a
 * pure rename, has no card to go to.
 * @param {ReviewArtifact} artifact
 * @param {PrState} state
 * @param {ReadonlyArray<import('./contract-types.js').FileEntry>} files
 * @param {(id: string) => string} current
 * @param {ReadonlySet<string>} folded the paths of the folders the reader folded
 */
function railFilesHtml(artifact, state, files, current, folded) {
  // A folder's row holds the list of what is under it, so folding it hides that list. The lists are
  // numbered for their buttons to name: a path can hold a space, which `aria-controls` splits on.
  let lists = 0
  /** @param {ReadonlyArray<import('./file-tree.js').TreeNode>} nodes @param {number} depth @returns {string} */
  const rows = (nodes, depth) =>
    nodes
      .map(node => {
        const indent = ` style="--depth:${depth}"`
        if (node.kind === 'dir') {
          const listId = `rail-dir-${++lists}`
          return `<li class="dir-row"${indent}>${folderHtml(node, !folded.has(node.path), listId)}<ul id="${listId}">${rows(node.children, depth + 1)}</ul></li>`
        }
        const { file } = node
        const status = file.entry?.status
        const oldPath = file.entry?.oldPath
        const first = file.parts[0]
        // One tooltip on the icon and on the path: on the link itself, a screen reader would read
        // it after the link's name.
        const what = oldPath === undefined ? status : `renamed from ${oldPath}`
        const tip = ` title="${esc(
          `${file.path}${what === undefined ? '' : `, ${what}`}${first === undefined ? ': no chunk to show on this canvas' : ''}`
        )}"`
        const mark =
          status === undefined
            ? '<span class="st"></span>'
            : `<span class="st ${status}"${tip}><svg viewBox="0 0 16 16" aria-hidden="true">${STATUS_ICONS[status]}</svg><span class="sr">${status} </span></span>`
        const reviewed = fileReviewed(file)
        // A rename shows its new name; the old path is in the tooltip and read out after the path.
        const said = `${oldPath === undefined ? '' : `<span class="sr">, from ${esc(oldPath)}</span>`}${reviewed === true ? '<span class="sr">, reviewed</span>' : ''}`
        const inner = `${mark}${filePathHtml(file.path, node.dirs, tip)}${filePointsHtml(file.points)}${said}`
        const read = file.parts.some(part => current(part.cardId) !== '') ? ' aria-current="true"' : ''
        const link =
          first === undefined
            ? `<span class="fl">${inner}</span>`
            : `<a class="fl" href="#file:${esc(file.path)}"${read}>${inner}</a>`
        const marks = file.parts
          .map(part => {
            const name =
              part.index === null
                ? `${titleText(part.layer.title)}, ignored`
                : `Layer ${part.index + 1} · ${titleText(part.layer.title)}`
            const label = `${file.path}, ${name}${part.reviewed ? ', reviewed' : ''}`
            const color = part.index === null ? '' : ` style="--dc:${dotColor(part.index)}"`
            const tab = part === first ? ' tabindex="-1"' : ''
            return `<a class="mk${part.index === null ? ' other' : ''}${part.reviewed ? ' on' : ''}" href="#${esc(part.cardId)}"${tab}${current(part.cardId)}${color} title="${esc(label)}" aria-label="${esc(label)}"></a>`
          })
          .join('')
        const classes = [
          'file-row',
          ...(reviewed === true ? ['is-reviewed'] : []),
          // Only Other changes holds it. A file no layer holds, such as a move, keeps its full weight.
          ...(reviewed === null && file.parts.length > 0 ? ['ignored'] : []),
        ]
        return `<li class="${classes.join(' ')}"${indent}>${link}${marks === '' ? '' : `<span class="marks">${marks}</span>`}</li>`
      })
      .join('')
  return `<ul class="rail-files">${rows(fileTree(changedFiles(artifact, files, state)), 0)}</ul>`
}

const TREE_KEYS = new Set(['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End'])

/**
 * Moves the keyboard in the Files index as in a tree: up and down through the rows on screen, Home
 * and End to the first and the last. Right opens a folder, then goes into it, and goes from a file
 * to its other parts' marks; left goes back, closes a folder, and goes up to the folder around.
 * @param {KeyboardEvent} event
 */
export function stepRailFiles(event) {
  if (!TREE_KEYS.has(event.key) || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) {
    return
  }
  const at = event.target instanceof Element ? event.target.closest('.rail-files :is(.dn, a)') : null
  const row = at?.closest('li')
  const head = row?.querySelector('.dn, .fl')
  if (!(head instanceof HTMLElement)) {
    return
  }
  const heads = Array.from(head.closest('.rail-files')?.querySelectorAll('.dn, a.fl') ?? []).filter(
    el => el.getClientRects().length > 0
  )
  const i = heads.indexOf(head)
  const open = head.getAttribute('aria-expanded')
  const across = open === null ? Array.from(row?.querySelectorAll('a:not([tabindex])') ?? []) : [head]
  const j = across.findIndex(el => el === at)
  /** @type {Element | null | undefined} */
  let to
  switch (event.key) {
    case 'ArrowDown':
      to = heads[i + 1]
      break
    case 'ArrowUp':
      to = heads[i - 1]
      break
    case 'Home':
      to = heads[0]
      break
    case 'End':
      to = heads.at(-1)
      break
    case 'ArrowRight':
      if (open === 'false') head.click()
      else to = open === 'true' ? (row?.contains(heads[i + 1] ?? null) ? heads[i + 1] : null) : across[j + 1]
      break
    case 'ArrowLeft':
      if (open === 'true') head.click()
      else to = across[j - 1] ?? row?.parentElement?.closest('li.dir-row')?.querySelector('.dn')
      break
  }
  event.preventDefault()
  if (to instanceof HTMLElement) to.focus()
}

/**
 * The rail's group of attention points in the one-point view: its stops, each layer's opening
 * then its points. It is drawn from the state, so a point acted on dims at once.
 * @param {ReviewArtifact} artifact
 * @param {PrState} state
 * @param {(id: string) => string} current
 */
function railPointsHtml(artifact, state, current) {
  const items = stopsOf(artifact)
    .map(stop => {
      const link = (/** @type {string} */ inner) =>
        `<a href="#${esc(stop.id)}"${current(stop.id)}>${inner}</a>`
      if (stop.kind === 'layer') {
        return `<li class="pt-layer">${link(`<span class="t">${titleHtml(stop.layer.title)}</span>`)}</li>`
      }
      const handled = pointStatus(stop.point, state) === 'open' ? '' : ' class="is-handled"'
      return `<li${handled}>${link(`${levelIconHtml(stop.point.level, null)}<span class="t">${titleHtml(stop.point.title)}</span>`)}</li>`
    })
    .join('')
  return `<li class="grp">${railViewSwitchHtml('points', true)}<ul class="rail-points">${items}</ul></li>`
}

/**
 * The layers, each with its progress and, with a render context, the lines it adds and removes,
 * under the switch, then the Other layer.
 * @param {ReviewArtifact} artifact
 * @param {PrState} state
 * @param {string} head the switch
 * @param {(id: string) => string} current
 */
function railLayersHtml(artifact, state, head, current) {
  const ctx = getRenderContext()
  const semantic = artifact.layers.filter(l => l.kind !== 'other')
  const other = artifact.layers.find(l => l.kind === 'other')
  const items = semantic
    .map((layer, i) => {
      const progress = layerProgress(layer, artifact.files, state)
      const dotClass = progress === 'done' ? 'dot on' : progress === 'partial' ? 'dot half' : 'dot'
      const dotLabel =
        progress === 'done' ? 'reviewed' : progress === 'partial' ? 'in progress' : 'not started'
      const reviewed = filesReviewed(layer, artifact.files, state)
      const files = layer.files.length
      const meta = reviewed > 0 && reviewed < files ? `${reviewed} of ${files} files` : fileCount(files)
      const changes = ctx === null ? null : layerChanges(layer, ctx.files, ctx.patches)
      const stat = changes === null ? '' : ` · ${diffstatHtml(changes.total, changes.tests)}`
      const risk = layer.risk.length > 0 ? ` · ${layer.risk.map(r => esc(r.label)).join(' · ')}` : ''
      const id = layerAnchorId(layer.key)
      return (
        `<li><a href="#${esc(id)}"${current(id)}><span class="${dotClass}" style="--dc:${dotColor(i)}" role="img" aria-label="${dotLabel}"></span>` +
        `<span class="n">${i + 1}</span><span class="t">${titleHtml(layer.title)}</span><span class="m">${meta}${stat}${risk}</span></a></li>`
      )
    })
    .join('')
  const otherItem = other
    ? `<li class="other"><a href="#${esc(layerAnchorId(other.key))}"${current(layerAnchorId(other.key))}><span class="t">${titleHtml(other.title)}</span><span class="m">${fileCount(other.files.length)}, ignored</span></a></li>`
    : ''
  return `<li class="grp">${head}<ul class="layers">${items}</ul></li>${otherItem}`
}

/**
 * The overview, then what `list` names under the switch: the layers by default; the attention
 * points the one-point view walks, on a canvas with points; or the Files index. `switchable`, on a
 * page that reads by attention points, offers the points in the switch on a canvas with points.
 * @param {ReviewArtifact} artifact
 * @param {PrState} state
 * @param {{ activeId?: string, list?: RailList, switchable?: boolean, folded?: ReadonlySet<string> }} [opts]
 * @returns {string}
 */
export function railInnerHtml(artifact, state, opts = {}) {
  const active = opts.activeId ?? 'overview'
  const current = /** @param {string} id */ id => (id === active ? ' aria-current="location"' : '')
  const points = openPoints(artifact.points, state).length
  const overview = `<li><a href="#overview"${current('overview')}><span class="t">Overview</span><span class="m">${points} open attention ${points === 1 ? 'point' : 'points'}</span></a></li>`
  const hasPoints = artifact.points.length > 0
  // A canvas with no points lists its layers in the one-point view.
  const list = opts.list === 'points' && !hasPoints ? 'layers' : (opts.list ?? 'layers')
  if (list === 'points') {
    return `<ul class="tree">${overview}${railPointsHtml(artifact, state, current)}</ul>`
  }
  const head = railViewSwitchHtml(list, hasPoints && opts.switchable === true)
  if (list === 'files') {
    const files = railFilesHtml(
      artifact,
      state,
      getRenderContext()?.files ?? [],
      current,
      opts.folded ?? new Set()
    )
    return `<ul class="tree">${overview}<li class="grp">${head}${files}</li></ul>`
  }
  return `<ul class="tree">${overview}${railLayersHtml(artifact, state, head, current)}</ul>`
}

/**
 * `list` and `switchable` stay on the rail as attributes, so it is drawn again the same way.
 * @param {ReviewArtifact} artifact
 * @param {PrState} state
 * @param {{ activeId?: string, list?: RailList, switchable?: boolean, folded?: ReadonlySet<string> }} [opts]
 * @returns {string}
 */
export function renderRail(artifact, state, opts = {}) {
  const attrs = ` data-list="${opts.list ?? 'layers'}"${opts.switchable === true ? ' data-switchable' : ''}`
  return `<nav class="rail" aria-label="Review layers"${attrs}>${railInnerHtml(artifact, state, opts)}</nav>`
}

/**
 * Draws the rail again from the current state, keeping the item the scrollspy marked and where
 * its lists were scrolled.
 * @param {ParentNode} root
 * @param {ReviewArtifact} artifact
 * @param {PrState} state
 * @param {ReadonlySet<string>} [folded] the paths of the folders the reader folded, which the list
 *   on screen shows when not given
 */
export function refreshRail(root, artifact, state, folded) {
  const rail = root.querySelector('nav.rail')
  if (!(rail instanceof HTMLElement)) {
    return false
  }
  const active = rail.querySelector('a[aria-current="location"]')?.getAttribute('href')?.slice(1)
  const focused = focusedRailItem(rail)
  const list = rail.getAttribute('data-list')
  const stripLeft = rail.querySelector('.tree')?.scrollLeft ?? 0
  const filesTop = rail.querySelector('.rail-files')?.scrollTop ?? 0
  rail.innerHTML = railInnerHtml(artifact, state, {
    ...(active === undefined ? {} : { activeId: active }),
    ...(isRailList(list) ? { list } : {}),
    switchable: rail.hasAttribute('data-switchable'),
    folded:
      folded ??
      new Set(
        Array.from(
          rail.querySelectorAll('[data-dir][aria-expanded="false"]'),
          b => b.getAttribute('data-dir') ?? ''
        )
      ),
  })
  const files = rail.querySelector('.rail-files')
  // The keyboard stays where it was, on the switch it pressed or the link it followed.
  if (focused !== null) {
    const again = rail.querySelector(focused)
    if (again instanceof HTMLElement) again.focus({ preventScroll: true })
  }
  // The lists drawn again keep where the reader left them; only the scrollspy moves them, as the
  // reading moves on. The rail beside the page is not drawn again, so it stays where it was.
  const strip = rail.querySelector('.tree')
  if (strip !== null) strip.scrollLeft = stripLeft
  if (files !== null) files.scrollTop = filesTop
  return true
}

/**
 * The selector of the rail's switch button, folder button or link that has the focus, which a new
 * drawing of the rail replaces, or null when the focus is elsewhere.
 * @param {HTMLElement} rail
 */
function focusedRailItem(rail) {
  const el = rail.ownerDocument.activeElement
  if (el === null || !rail.contains(el)) {
    return null
  }
  const view = el.getAttribute('data-view')
  const dir = el.getAttribute('data-dir')
  const href = el.getAttribute('href')
  return view !== null
    ? `button[data-view="${cssEscape(view)}"]`
    : dir !== null
      ? `button[data-dir="${cssEscape(dir)}"]`
      : href !== null
        ? `a[href="${cssEscape(href)}"]`
        : null
}
