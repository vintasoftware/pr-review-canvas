// @ts-check
// The tour's screens as HTML strings. A step is drawn once, with its text boxes and its frames; the
// parts that answers and messages change are drawn into the elements marked `data-part`, so a new
// message never takes the words out of a box. Everything built from data goes through esc().
/** @typedef {import('./model.js').TourData} TourData */
/** @typedef {import('./model.js').Step} Step */
/** @typedef {import('./model.js').ReaderState} ReaderState */
/** @typedef {import('./model.js').Message} Message */
/** @typedef {import('./model.js').Pick} Pick */
/** @typedef {import('./model.js').Mode} Mode */
/** Whether the reader's session is there: woken by each message, or looking every few minutes. @typedef {'wakes' | 'checks' | null} Watching */
/** @typedef {import('./live.js').SignOff} SignOff */
import { highlightHunk } from '../js/highlight.js'
import { langForPath } from '../js/lang.js'
import { COPY, esc, inline, rich } from './markdown.js'
import {
  answerOf,
  authorPrompt,
  changeWord,
  counted,
  minutesOf,
  pickSettled,
  planBasis,
  planOf,
  reviewSuggestion,
} from './model.js'

const KIND = {
  cover: 'Overview',
  landmark: 'Landmark',
  decision: 'Decision',
  question: 'Question',
  plan: 'The plan',
}
const GROUPS = /** @type {const} */ ([
  ['cover', ''],
  ['landmark', 'Landmarks'],
  ['decision', 'Decisions'],
  ['question', 'Questions'],
  ['plan', ''],
])
const STAGE = {
  background: 'Before this change',
  world: 'What it means',
  why: 'Why',
  respect: 'What to respect',
}
const CATEGORY = {
  'trade-off': 'Trade-off',
  architecture: 'Architecture',
  product: 'Product and feel',
  pokayoke: 'Pokayoke',
  nfr: 'Non-functional',
  spec: 'Spec fidelity',
}

/** @param {string} act @param {string} label @param {string} [more] attributes and classes, written by hand */
function button(act, label, more = '') {
  return `<button type="button" data-act="${act}" ${more}>${label}</button>`
}

/** A text box with a mic beside it. @param {string} id @param {string} label @param {string} text */
function box(id, label, text) {
  return `<label for="${id}">${label}</label>
<div class="box"><textarea id="${id}" rows="3" maxlength="4000">${esc(text)}</textarea>${button('mic', '', `class="icon mic" data-for="${id}" aria-label="Speak" title="Speak" hidden`)}</div>`
}

/** A part of a card that the reader opens. @param {string} title @param {string} body @param {string} [more] */
const fold = (title, body, more = '') =>
  `<details class="fold" ${more}><summary>${title}</summary><div class="fold-b">${body}</div></details>`

/** The head of a step's card. @param {string} kind @param {string} what @param {string} title @param {string} [more] at the end of its first line */
const cardHead = (kind, what, title, more = '') =>
  `<header class="card-h"><div class="lbl">${kind}${what === '' ? '' : ` <span class="pill">${what}</span>`}${more}</div><h2 tabindex="-1">${title}</h2></header>`

/** A titled list, one row each. @param {string} title @param {string[]} rows @param {'ul' | 'ol'} [tag] */
const rowsHtml = (title, rows, tag = 'ul') =>
  rows.length === 0
    ? ''
    : `<section class="rows"><h3>${title}</h3><${tag}>${rows.map(r => `<li>${r}</li>`).join('')}</${tag}></section>`

// ---- around the steps -------------------------------------------------------------------------

/** @param {TourData} data */
export function headerHtml({ tour, canvas }) {
  const { pr } = tour
  const number =
    pr.number === null
      ? ''
      : `<a class="num" href="${esc(pr.url)}" title="Open the pull request">#${pr.number}</a> `
  const touches = tour.blastRadius.map(b => `<span class="pill">${esc(b)}</span>`).join(' ')
  const open =
    canvas === null
      ? ''
      : ` <a class="pill canvas" href="${esc(canvas)}" target="_blank" rel="noopener" title="${canvas.startsWith('http://localhost') ? 'Open it in the review app on this computer, where pr-review serve runs' : 'Open it in the viewer'}">open canvas</a>`
  return `<h1>${number}${esc(pr.title)}${open}</h1>
<p class="meta"><span>by <b>${esc(pr.author)}</b></span><span class="stat"><span class="plus">+${pr.additions}</span> <span class="minus">−${pr.deletions}</span></span><span>${counted(pr.changedFiles, 'file')}</span>${touches === '' ? '' : `<span>touches ${touches}</span>`}</p>`
}

const MARKS = {
  done: 'done',
  wrong: 'not right yet',
  open: '',
}

/**
 * Every step, grouped by kind and marked as GitHub marks its checks.
 * @param {Step[]} steps
 * @param {{ at: number, progress: (step: Step) => 'done' | 'wrong' | 'open' | null, unread: (step: Step) => boolean }} now
 */
export function stepsHtml(steps, { at, progress, unread }) {
  const row = (/** @type {Step} */ s) => {
    const i = steps.indexOf(s)
    const mark = progress(s)
    const notes = [mark === null ? '' : MARKS[mark], unread(s) ? 'new answer' : ''].filter(n => n !== '')
    return `<li><a href="#${s.id}" ${mark === null ? '' : `data-mark="${mark}"`} ${i === at ? 'aria-current="step"' : ''}><span class="t">${inline(s.title)}</span>${notes.length === 0 ? '' : ` <span class="sr">(${notes.join(', ')})</span>`}${unread(s) ? '<span class="new" aria-hidden="true">new</span>' : ''}</a></li>`
  }
  return GROUPS.map(([kind, name]) => {
    const group = steps.filter(s => s.kind === kind)
    if (group.length === 0) return ''
    const done = group.filter(s => progress(s) === 'done').length
    const count = `<span aria-hidden="true">${done}/${group.length}</span><span class="sr">${done} of ${group.length} done</span>`
    return `${name === '' ? '' : `<h3>${name} ${count}</h3>`}<ol>${group.map(row).join('')}</ol>`
  }).join('')
}

/** The step on screen, on the button that opens the list of steps in a narrow window. @param {Step[]} steps @param {number} at */
export function whereHtml(steps, at) {
  return `<span class="n">${at + 1} of ${steps.length}</span> <span class="t">${inline(steps[at]?.title ?? '')}</span>`
}

/** @param {Step[]} steps @param {number} at */
export function navHtml(steps, at) {
  const on = at === steps.length - 1 ? '' : button('next', at === 0 ? 'Start' : 'Next', 'class="go"')
  return `${button('back', 'Back', at === 0 ? 'disabled' : '')}<span class="hint n">${at + 1} of ${steps.length}</span>${on}`
}

/** @type {Record<string, string>} */
const TROUBLE = {
  slow: 'Your saved answers are still loading. You can keep answering.',
  lost: 'The connection to your saved answers was lost. Reload the page to go on.',
  unsaved: 'Your last answer could not be saved.',
  readonly:
    'Your answers are not saved, because you can only view this tour. To save them, ask its owner to make you a Contributor in the Share menu.',
  alone:
    'Nothing is saved here. To keep your answers and talk to Claude, open the tour on claude.ai and sign in.',
}

/**
 * What the reader should know before answering.
 * @param {{ trouble: string | null, outdated: string | null, isOwner: boolean }} at
 */
export function noticeHtml({ trouble, outdated, isOwner }) {
  return [
    trouble === null ? '' : `<p>${TROUBLE[trouble]}</p>`,
    outdated === null
      ? ''
      : `<p><span>This tour is of an earlier version of the change. The latest is <code>${esc(outdated.slice(0, 7))}</code>.${isOwner ? '' : ' Its owner can update it.'}</span>${isOwner ? button('update', 'Update tour') : ''}${button('dismiss', 'Dismiss', 'title="Hide this until there is a newer version"')}</p>`,
  ].join('')
}

/** The keys, in the help dialog. */
export function helpHtml() {
  const keys = [
    ['← →', 'the step before, the step after'],
    ['k', 'keep'],
    ['c', 'change'],
    ['s', 'something else'],
    ['i', 'show the code behind a landmark'],
    ['/', 'write to Claude about this step'],
    ['Esc', 'close AI Chat'],
    ['?', 'this list'],
  ]
  return `<h2>Keys</h2><dl>${keys.map(([k, what]) => `<dt><kbd>${k}</kbd></dt><dd>${what}</dd>`).join('')}</dl>${button('close-help', 'Close')}`
}

// ---- AI Chat ----------------------------------------------------------------------------------

/**
 * Whether anyone is there to answer.
 * @param {Watching} watching @param {string} command
 * @param {boolean} [rings] whether a session started with the command could be woken by the page
 */
export function watchHtml(watching, command, rings = false) {
  if (watching === 'wakes') return '<p class="watch on">Your Claude is watching this tour.</p>'
  const about = 'Copy a message to send in Claude Code. Claude then answers right away.'
  const faster = `<code hidden>${esc(command)}</code> ${button('copy', 'Answer faster', `data-copied="Copied. Paste it in Claude Code" title="${about}"`)}`
  return watching === 'checks'
    ? `<p class="watch on">Your Claude checks this tour from time to time. ${rings ? faster : ''}</p>`
    : `<p class="watch off"><span>No Claude is watching. To get answers, send this to Claude Code in your clone: <code>${esc(command)}</code></span>${COPY}</p>`
}

/**
 * What the reader should know before they write: what keeps a message from being sent, or who reads it.
 * @param {{ trouble: string | null, joined: boolean, watching: Watching, command: string, rings?: boolean }} at
 */
export function chatStatusHtml({ trouble, joined, watching, command, rings }) {
  if (trouble !== null) return `<p class="watch off">${TROUBLE[trouble]}</p>`
  return joined ? watchHtml(watching, command, rings) : '<p class="hint">Connecting…</p>'
}

/** Whether the reader can still take a message back: the session has not taken it. @param {Message} m */
export const queued = m => m.role === 'reader' && m.status === 'waiting' && m.text !== ''

/** One step's conversation, or part of it. @param {Message[]} said @param {string | null} [blobBase] */
export function threadHtml(said, blobBase = null) {
  /** The files as they were when the reader asked: a later commit has other lines there. @param {Message} m */
  const base = m => {
    const { headSha } = said.find(asked => asked.id === m.replyTo) ?? m
    return blobBase && blobBase.replace(/[^/]+\/$/, `${headSha}/`)
  }
  /** @param {Message} m */
  const controls = m => {
    const id = `data-id="${esc(m.id)}"`
    const edits = m.kind === 'question' || m.kind === 'change'
    return `<p class="queued">Waiting${edits ? button('take-back', 'Edit', `${id} data-edit`) : ''}${button('take-back', 'Remove', id)}</p>`
  }
  return said
    .filter(m => m.text !== '')
    .map(
      m =>
        `<div class="turn ${m.role}"><b>${m.role === 'claude' ? 'Claude' : 'You'}</b>${rich(m.text, base(m))}${queued(m) && !said.some(a => a.replyTo === m.id) ? controls(m) : ''}</div>`
    )
    .join('')
}

/** @type {Partial<Record<Message['kind'], string>>} */
const DOING = {
  enough: 'Claude is restating the change…',
  finish: 'Claude is filing the plan…',
  apply: 'Claude is making the changes…',
  update: 'Claude is updating the tour…',
}

/** What becomes of a message nobody answered yet. @param {Message | undefined} due @param {Watching} watching */
export function waitingHtml(due, watching) {
  if (due === undefined) return ''
  const now =
    watching === null
      ? 'Sent. Claude answers once it is watching this tour.'
      : due.status === 'reading'
        ? (DOING[due.kind] ?? 'Claude is reading the code to answer…')
        : watching === 'wakes'
          ? 'Sent. Claude takes it in a moment.'
          : 'Sent. Claude answers the next time it checks this tour.'
  return `<p class="waiting">${now}</p>`
}

/** What the pane says where nobody asked anything yet. @param {Step} step */
export function emptyHtml(step) {
  const about =
    step.kind === 'cover'
      ? 'the tour, or the change it explains'
      : step.kind === 'plan'
        ? 'the plan'
        : `this ${step.kind}`
  return `<p class="hint">Ask about ${about}. Claude answers from the code and does not edit it.</p>`
}

/** The conversation on screen, on the button that opens the list of them. @param {Step} step @param {number} fresh */
export function threadHeadHtml(step, fresh) {
  return `<span class="sr">Conversations.</span> <span class="n">About</span><span class="t">${step.kind === 'cover' ? 'The whole tour' : inline(step.title)}</span>${fresh === 0 ? '' : `<span class="new">${fresh} new</span>`}`
}

/**
 * Every conversation of the tour, by step. Choosing one goes to its step.
 * @param {Step[]} steps
 * @param {{ at: number, state: (step: Step) => { count: number, waiting: boolean, unread: boolean } | null }} now
 */
export function threadsHtml(steps, { at, state }) {
  const rows = steps.flatMap((s, i) => {
    const thread = state(s)
    if (thread === null) return []
    const fresh = !thread.waiting && thread.unread
    const said = thread.waiting ? 'waiting' : fresh ? 'new answer' : counted(thread.count, 'message')
    return `<li><a href="#${s.id}" ${i === at ? 'aria-current="step"' : ''}><span class="t">${s.kind === 'cover' ? 'The whole tour' : inline(s.title)}</span><span class="${fresh ? 'new' : 'hint'}">${said}</span></a></li>`
  })
  return rows.length === 0
    ? '<p class="hint">No conversations yet. Ask from any step.</p>'
    : `<ul>${rows.join('')}</ul>`
}

/**
 * A change Claude restated, for the reader to edit and approve.
 * @param {import('./model.js').Restatement | undefined} change
 */
export function restatementHtml(change) {
  if (change === undefined) return ''
  return `<div class="proposal"><h3>Proposed change</h3>
<label for="re-what">What changes</label><textarea id="re-what" rows="2">${esc(change.what)}</textarea>
<label for="re-where">Where, one place per line</label><textarea id="re-where" rows="2">${esc(change.where.join('\n'))}</textarea>
<label for="re-same">What stays the same</label><textarea id="re-same" rows="2">${esc(change.unchanged ?? '')}</textarea>
<p class="row">${button('approve', 'Add to plan', 'class="go"')}</p></div>`
}

// ---- the steps --------------------------------------------------------------------------------

/**
 * @param {Step} step
 * @param {TourData} data
 * @param {(id: string) => string} draft what the reader last typed in a box
 */
export function stepHtml(step, data, draft) {
  if (step.kind === 'cover') return coverHtml(data)
  if (step.kind === 'landmark') return landmarkHtml(step.landmark, data, draft)
  if (step.kind === 'decision') return decisionHtml(step.decision, data, draft)
  if (step.kind === 'question') return questionHtml(step.question)
  return planHtml(data)
}

/** The words of the project and its field that the tour uses, for a reader who does not know them. @param {TourData['tour']['background']} topics */
const backgroundHtml = topics =>
  topics.length === 0
    ? ''
    : fold(
        'Background',
        `<dl class="terms">${topics.map(t => `<dt>${inline(t.topic)}</dt><dd>${inline(t.explanation)}</dd>`).join('')}</dl>`,
        'open'
      )

/** @param {TourData} data */
function coverHtml({ tour, options }) {
  const quiz = options.finalQuiz === 'off' ? [] : tour.quiz
  const link = (/** @type {string} */ id, /** @type {string} */ title) =>
    `<a href="#${id}">${inline(title)}</a>`
  return `<article class="card">${cardHead(KIND.cover, `about ${minutesOf(tour)} minutes`, 'What is in this tour')}
<div class="card-b"><p class="lead">${counted(tour.landmarks.length, 'landmark')} to read, ${counted(tour.decisions.length, 'decision')} to make${quiz.length === 0 ? '' : `, then ${counted(quiz.length, 'question')} on what you read`}. At the end you get a plan to act on.</p>
<div data-part="mode"></div></div>
${backgroundHtml(tour.background)}
${rowsHtml(
  'Landmarks',
  tour.landmarks.map(l => link(`landmark-${l.id}`, l.title)),
  'ol'
)}
${rowsHtml(
  'Decisions',
  tour.decisions.map(d => link(`decision-${d.key}`, d.title)),
  'ol'
)}
<div data-part="people"></div></article>`
}

/** Whether the reader is done with a landmark, as GitHub says it of a file. @param {boolean} viewed */
export function viewedHtml(viewed) {
  return `<label class="viewed"><input type="checkbox" id="viewed" ${viewed ? 'checked' : ''}> Viewed</label>`
}

/** @param {Mode} mode @param {TourData['tour']['pr']} pr */
export function modeHtml(mode, pr) {
  return `<label class="check"><input type="checkbox" id="mode" ${mode === 'author' ? 'checked' : ''}> I am settling this ${changeWord(pr)} as its author</label>
<p class="hint">${
    mode === 'author'
      ? 'Your decisions are shown to everyone who takes the tour.'
      : 'Only you see your answers. Others see that you finished the tour.'
  }</p>`
}

/** @param {Record<string, { name: string }>} names @param {string} id */
export const nameOf = (names, id) => names[id]?.name || 'Someone'

/**
 * Who finished the tour, on this commit or an earlier one.
 * @param {SignOff[]} signOffs @param {Record<string, { name: string }>} names @param {string} headSha
 */
export function peopleHtml(signOffs, names, headSha) {
  return rowsHtml(
    'Taken by',
    signOffs.map(
      s =>
        `${esc(nameOf(names, s.id))}, as ${s.mode === 'author' ? 'the author' : 'a reviewer'}, on ${esc(String(s.at).slice(0, 10))}${s.headSha === headSha ? '' : ' (an earlier commit)'}`
    )
  )
}

/**
 * @param {import('./model.js').Landmark} l @param {TourData} data @param {(id: string) => string} draft
 */
function landmarkHtml(l, data, draft) {
  const note = draft(`note-${l.id}`)
  const explained = l.literate.length > 0
  const tabs = explained
    ? `<div class="tabs" role="group" aria-label="How to show the code">${button('code', 'Explained', 'data-view="literate" aria-pressed="true"')}${button('code', 'Diff only', 'data-view="raw" aria-pressed="false"')}</div>`
    : ''
  const code = `${tabs}<div data-code>${codeHtml(l, data.blobBase, explained ? 'literate' : 'raw')}</div>`
  const files = counted(new Set(l.code.map(c => c.path)).size, 'file')
  return `<article class="card" data-comment-target>${cardHead(KIND.landmark, STAGE[l.stage], inline(l.title), '<span data-part="viewed"></span>')}
<div class="card-b"><p class="lead">${inline(l.lead)}</p></div>
${l.scene === undefined ? '' : '<div class="frame" data-frame="scene"></div>'}
${l.micro === undefined ? '' : '<div class="frame" data-frame="micro"></div>'}
<div class="card-b prose">${l.body.map(p => `<p>${inline(p)}</p>`).join('')}</div>
${l.code.length === 0 ? '' : fold(`The code behind it <span class="hint">${files}</span>`, code, 'id="code"')}
${fold('Your note for the plan', box(`note-${l.id}`, 'Write down things to consider or fix. They go into the plan at the end of the tour.', note), `id="note" ${note === '' ? '' : 'open'}`)}</article>`
}

/**
 * The code behind a landmark: the diff's chunks, or the same chunks inside the prose that explains
 * them.
 * @param {import('./model.js').Landmark} l @param {string | null} blobBase @param {'literate' | 'raw'} view
 */
export function codeHtml(l, blobBase, view) {
  const chunk = (/** @type {{ path: string, diff: string } | undefined} */ c) =>
    c === undefined ? '' : chunkHtml(c, blobBase)
  return view === 'raw'
    ? l.code.map(chunk).join('')
    : l.literate
        .map(b =>
          typeof b === 'string'
            ? `<p class="prose">${inline(b)}</p>`
            : chunk('chunk' in b ? l.code[b.chunk] : b)
        )
        .join('')
}

/** A file's path, opening it on the forge when there is one. @param {string} path @param {string | null} blobBase @param {string} [line] */
function fileHtml(path, blobBase, line = '') {
  const url = `${blobBase}${path.split('/').map(encodeURIComponent).join('/')}${line}`
  return blobBase === null ? esc(path) : `<a href="${esc(url)}">${esc(path)}</a>`
}

/**
 * What a line of a diff is, by its first character; any other is context. The note is
 * "\ No newline at end of file", a line of neither version.
 * @type {Record<string, string>}
 */
const LINE_TYPES = { '+': 'add', '-': 'del', '\\': 'note' }

/** One chunk of the diff, its lines numbered on both sides. @param {{ path: string, diff: string }} chunk @param {string | null} blobBase */
export function chunkHtml({ path, diff }, blobBase) {
  const [header = '', ...lines] = diff.split('\n')
  const from = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(header)
  let old = Number(from?.[1] ?? 1)
  let now = Number(from?.[2] ?? 1)
  const name = fileHtml(path, blobBase, `#L${now}`)
  const rows = lines.map(line => ({
    mark: line.slice(0, 1),
    type: LINE_TYPES[line.slice(0, 1)] ?? 'ctx',
    code: line.slice(1),
    html: /** @type {string | null} */ (null),
  }))
  highlightHunk({ entries: rows.filter(({ type }) => type !== 'note') }, langForPath(path))
  const drawn = rows.map(({ mark, type, code, html }) => {
    const before = type === 'add' || type === 'note' ? '' : old++
    const after = type === 'del' || type === 'note' ? '' : now++
    return `<tr class="${type}"><td>${before}</td><td>${after}</td><td>${esc(mark)}${html ?? esc(code)}</td></tr>`
  })
  return `<figure class="diff"><figcaption>${name} <span>${esc(header)}</span></figcaption><div class="scroll"><table>${drawn.join('')}</table></div></figure>`
}

/** @param {import('./model.js').Decision} d @param {TourData} data @param {(id: string) => string} draft */
function decisionHtml(d, data, draft) {
  const at = `<code>${esc(d.anchor.path)}:${d.anchor.line}</code>`
  const link =
    data.blobBase === null
      ? at
      : `<a href="${esc(data.blobBase + d.anchor.path.split('/').map(encodeURIComponent).join('/'))}#L${d.anchor.line}">${at}</a>`
  const landmark = data.tour.landmarks.find(l => l.id === d.landmark)?.title ?? ''
  const step = (/** @type {string} */ s) => `<li>${/[`]/.test(s) ? inline(s) : `<code>${esc(s)}</code>`}</li>`
  const recipe =
    d.tryIt === undefined
      ? ''
      : fold(
          'Try it yourself',
          `<ol>${d.tryIt.steps.map(step).join('')}</ol><p>Look at:</p><ul>${d.tryIt.look.map(s => `<li>${inline(s)}</li>`).join('')}</ul>`
        )
  return `<article class="card" data-comment-target>${cardHead(KIND.decision, CATEGORY[d.category], inline(d.title))}
<div class="card-b"><p class="lead">${inline(d.context)}</p>
<p class="hint">Explained at <a href="#landmark-${d.landmark}">${inline(landmark)}</a>, in ${link}</p></div>
<div data-part="options"></div>
<section class="other" data-part="other" hidden><div data-part="words">${box(`other-${d.key}`, 'What would you rather have?', draft(`other-${d.key}`))}</div>
<div data-part="talk"></div><div data-part="proposal"></div></section>
${recipe}</article>`
}

/**
 * The three answers. Nothing is chosen until the reader chooses. `keep` is always what the code does now.
 * @param {import('./model.js').Decision} d @param {Pick | undefined} pick @param {string | null} shared what the author answered, for reference
 */
export function optionsHtml(d, pick, shared) {
  const option = (
    /** @type {Pick['pick']} */ side,
    /** @type {string} */ label,
    /** @type {string} */ html,
    /** @type {string} */ key,
    word = ''
  ) =>
    `<label class="option"><input type="radio" name="pick" value="${side}" ${pick?.pick === side ? 'checked' : ''}><span><b>${word}${inline(label)}${side === 'keep' ? ' <span class="pill">In the code</span>' : ''}</b> ${html}</span> <kbd>${key}</kbd></label>`
  const weighed = (/** @type {import('./model.js').Decision['keep']} */ { good, bad }) =>
    `<span class="good"><i>Good:</i> ${inline(good)}</span> <span class="bad">${bad === null ? 'No real downside.' : `<i>Bad:</i> ${inline(bad)}`}</span>`
  const other = pick?.change?.what ?? 'Tell Claude what you want instead.'
  const settled = `<p class="row">${pick?.pick === 'keep' ? '' : '<span class="watch on">In your plan.</span>'}${pick?.pick === 'other' ? button('revise', 'Edit') : ''}${button('undo', 'Clear answer')}</p>`
  return `<fieldset class="options"><legend class="sr">${esc(d.title)}</legend>${option('keep', d.keep.label, weighed(d.keep), 'k', 'Keep: ')}${option('change', d.change.label, weighed(d.change), 'c', 'Change: ')}${option('other', 'Something else', `<span>${inline(other)}</span>`, 's')}</fieldset>
${shared === null ? '' : `<p class="hint">For reference: ${esc(shared)}.</p>`}
${pickSettled(pick) ? settled : ''}`
}

/**
 * Where the reader's own change stands, on the decision itself: the talk is in AI Chat.
 * @param {{ talks: boolean, begun: boolean, waiting: boolean, proposed: boolean }} at `talks`: whether Claude talks it through here
 */
export function talkHtml({ talks, begun, waiting, proposed }) {
  const own = button('own-words', 'Add to plan', talks ? '' : 'class="go"')
  if (!talks) return `<p class="row">${own}</p>`
  if (!begun && !proposed) return `<p class="row">${button('say', 'Discuss', 'class="go"')}${own}</p>`
  if (proposed)
    return `<p role="status">Claude proposed a change for you to approve.</p>
<p class="row">${button('open-chat', 'Review', 'class="go"')}</p>`
  return `<p role="status">You are discussing this with Claude. ${waiting ? 'It is reading your message.' : 'It is your turn.'}</p>
<p class="row">${button('open-chat', 'Open AI Chat')}${own}</p>`
}

/** @param {import('./model.js').QuizQuestion} question */
function questionHtml(question) {
  return `<article class="card">${cardHead(KIND.question, '', inline(question.question))}<div data-part="answers"></div></article>`
}

/** @param {import('./model.js').QuizQuestion} q @param {ReaderState} state @param {string} landmark */
export function answersHtml(q, state, landmark) {
  const { chosen, right } = answerOf(state, q)
  return `<div class="options">${q.options
    .map((o, i) => {
      const tried = chosen.includes(i)
      const cls = !tried ? '' : i === q.answer ? 'right' : 'wrong'
      return `<button type="button" class="option ${cls}" data-act="answer" data-option="${i}" aria-pressed="${tried}" ${right ? 'disabled' : ''}><span>${inline(o)}</span></button>`
    })
    .join('')}</div>
<div role="status">${
    chosen.length === 0
      ? ''
      : right
        ? `<p class="told right"><b>Right.</b> ${inline(q.why)}</p>`
        : `<p class="told wrong"><b>Not that one.</b> <a href="#landmark-${q.landmark}">Look again at “${inline(landmark)}”</a>, then try another.</p>`
  }</div>`
}

/** @param {TourData} data */
function planHtml({ tour, blobBase }) {
  const left = tour.notToured.map(
    n => `<li>${inline(n.title)}: ${n.paths.map(p => fileHtml(p, blobBase)).join(', ')}</li>`
  )
  return `<article class="card">${cardHead(KIND.plan, '', 'What you settled')}
<div data-part="plan"></div>
${left.length === 0 ? '' : fold('What the tour left out', `<ul>${left.join('')}</ul>`)}</article>
<section class="card merge" aria-label="Confirm the plan" data-part="handoff"></section>`
}

/** @param {TourData} data @param {ReaderState} state @param {Step[]} left what the plan still waits for */
export function planListHtml({ tour }, state, left) {
  const { kept, changes, notes } = planOf(tour, state)
  return (
    rowsHtml(
      'To answer',
      left.map(s => `<a href="#${s.id}">${inline(s.title)}</a>`)
    ) +
    rowsHtml(
      'To change',
      changes.map(
        ({ decision: d, change }) =>
          `<a href="#decision-${d.key}">${inline(d.title)}</a><p>${inline(change.what)}</p><p class="hint">${esc(change.where.join(', '))}${change.unchanged ? `<br>Stays the same: ${inline(change.unchanged)}` : ''}</p>`
      )
    ) +
    rowsHtml(
      'Kept',
      kept.map(d => `<a href="#decision-${d.key}">${inline(d.title)}</a><p>${inline(d.keep.label)}</p>`)
    ) +
    rowsHtml(
      'Your notes',
      notes.map(
        n => `<a href="#landmark-${n.landmark.id}">${inline(n.landmark.title)}</a><p>${esc(n.text)}</p>`
      )
    )
  )
}

/**
 * Confirming the plan, and what to do with it once confirmed. With every decision kept and no note there
 * is no plan: the reader only says that they are done.
 * @param {TourData} data
 * @param {{ state: ReaderState, mode: Mode, author: import('./model.js').AuthorAnswers | null, live: boolean, readonly: boolean, watching: Watching, command: string, left: Step[], said: Message[], due: Message | undefined }} at
 *   `left` is what the plan still waits for, `said` what came of this very plan, and `due` what of it nobody answered yet.
 *   `readonly` is a reader who can only view: nothing they confirm would be saved.
 */
export function handoffHtml(data, at) {
  const { state, mode, author, live, readonly, watching, command, left, said, due } = at
  const { finished } = state
  const { kept, changes, notes } = planOf(data.tour, state)
  if (left.length > 0) return '<p>Answer what is left to finish the tour.</p>'
  const plan = changes.length + notes.length > 0
  const again = finished?.headSha === data.tour.headSha
  const current = again && finished.basis === planBasis(data.tour, state, mode)
  const seen =
    mode === 'author'
      ? 'everyone who takes the tour can see your decisions'
      : 'others can see that you finished the tour'
  const go = button('confirm', plan ? 'Confirm plan' : 'Finish tour', 'class="go"')
  const lost = live && current && finished.filed !== true
  if (!plan) {
    const nothing = '<p class="watch on">There is nothing to change.</p>'
    if (readonly) return nothing
    if (lost) return `${nothing}<p>This could not be saved. Try again.</p><p class="row">${go}</p>`
    return current
      ? `${nothing}<p><b>Finished.</b></p>${threadHtml(said, data.blobBase)}${waitingHtml(due, watching)}`
      : `${nothing}<p>When you finish, ${seen}.</p><p class="row">${go}</p>`
  }
  const settling = mode === 'author'
  const text = settling ? authorPrompt(data, state) : reviewSuggestion(data, state, author)
  const copy = button('copy', settling ? 'Copy prompt' : 'Copy suggestion')
  const written = fold(
    settling ? 'The prompt' : 'The suggestion',
    `<pre id="plan-text" tabindex="0">${esc(text)}</pre>`
  )
  if (readonly) {
    const { pr } = data.tour
    const open =
      pr.number === null
        ? ''
        : `<a href="${esc(pr.url)}" target="_blank" rel="noopener">Open ${changeWord(pr) === 'MR' ? 'merge' : 'pull'} request</a>`
    return `<p>You can only view this tour, so your plan is not saved here. ${settling ? 'Copy the prompt for your agent.' : 'Copy the suggestion into your review.'}</p>
<p class="row">${copy}${open}</p>
${written}`
  }
  const status = `<p class="watch on">${counted(kept.length + changes.length, 'decision')} settled: ${kept.length} kept, ${changes.length} to change.</p>${live ? watchHtml(watching, command) : ''}`
  if (!current) {
    const gets =
      mode !== 'author'
        ? 'you get a suggestion for your review, and '
        : changes.length === 0
          ? ''
          : 'you get a prompt for making these changes, and '
    return `${status}<p>${again ? 'You changed an answer after confirming. Confirm the plan again to update it.' : `When you confirm, ${gets}${seen}.`}</p>
<p class="row">${go}</p>`
  }
  if (lost) {
    return `${status}<p>The plan could not be saved. Try again, or copy it.</p>
<p class="row">${go}${copy}</p>
${written}`
  }
  const applied = said.some(m => m.kind === 'apply')
  const next =
    mode === 'author'
      ? changes.length === 0
        ? 'You kept every decision. Your notes are in the prompt.'
        : 'Claude can make these changes in your clone and run the project checks. It asks you before it commits.'
      : data.tour.pr.number === null || changes.length === 0
        ? 'Copy the suggestion into your review.'
        : 'Claude adds each change request to your pending review as a draft comment. You decide which ones to send.'
  return `${status}<p><b>Confirmed.</b> ${next}</p>
<p class="row">${live && settling && changes.length > 0 && !applied ? button('apply', 'Make changes', 'class="go"') : ''}${copy}</p>
${threadHtml(said, data.blobBase)}${waitingHtml(due, watching)}
${written}`
}
