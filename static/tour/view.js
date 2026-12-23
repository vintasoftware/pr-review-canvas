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
/** @typedef {import('./live.js').SignOff} SignOff */
import {
  answerOf,
  authorPrompt,
  counted,
  minutesOf,
  pickSettled,
  planBasis,
  planOf,
  reviewSuggestion,
} from './model.js'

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

/** @param {unknown} text */
export function esc(text) {
  return String(text).replace(
    /[&<>"']/g,
    c =>
      /** @type {Record<string, string>} */ ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      })[c] ?? c
  )
}

/** Prose with `code` spans, the one bit of markup the tour's own text carries. @param {string} text */
export function inline(text) {
  return esc(text).replace(/`([^`]+)`/g, '<code>$1</code>')
}

/**
 * A message as light Markdown: fences, lists, `code`, and **bold**. A link stays as written, since
 * the words may come from code the session read.
 * @param {string} text
 */
export function rich(text) {
  return text
    .split(/^```[^\n]*\n([\s\S]*?)^```[ \t]*$/m)
    .map((part, i) => {
      if (i % 2 === 1) return `<pre>${esc(part)}</pre>`
      return part
        .split(/\n{2,}/)
        .filter(block => block.trim() !== '')
        .map(block => {
          const lines = block.trim().split('\n')
          const styled = (/** @type {string} */ s) =>
            inline(s).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
          return lines.every(l => /^\s*[-*] /.test(l))
            ? `<ul>${lines.map(l => `<li>${styled(l.replace(/^\s*[-*] /, ''))}</li>`).join('')}</ul>`
            : `<p>${lines.map(styled).join('<br>')}</p>`
        })
        .join('')
    })
    .join('')
}

/** @param {string} act @param {string} label @param {string} [more] attributes and classes, written by hand */
function button(act, label, more = '') {
  return `<button type="button" data-act="${act}" ${more}>${label}</button>`
}

/** A text box with a mic beside it. @param {string} id @param {string} label @param {string} text */
function box(id, label, text) {
  return `<label for="${id}">${label}</label>
<div class="box"><textarea id="${id}" rows="3" maxlength="4000">${esc(text)}</textarea>${button('mic', 'Speak', `class="quiet mic" data-for="${id}" hidden`)}</div>`
}

// ---- around the steps -------------------------------------------------------------------------

/** @param {TourData} data */
export function headerHtml({ tour, options: _options }) {
  const { pr } = tour
  const name = pr.number === null ? esc(pr.headRef) : `<a href="${esc(pr.url)}">#${pr.number}</a>`
  return `<div class="wide"><h1><span class="sign">Tour</span> ${esc(pr.title)}</h1>
<p>${name} by ${esc(pr.author)} <span class="plus">+${pr.additions}</span> <span class="minus">−${pr.deletions}</span> in ${counted(pr.changedFiles, 'file')}${tour.blastRadius.length === 0 ? '' : ` · touches ${esc(tour.blastRadius.join(', '))}`}</p></div>`
}

/**
 * The route: every step as a stop, done, here, ahead, or closed until a decision is settled.
 * @param {Step[]} steps @param {number} at @param {number} open the first step that is closed, or -1
 * @param {(step: Step) => boolean} done
 */
export function railHtml(steps, at, open, done) {
  return `<ol class="wide">${steps
    .map((s, i) => {
      const closed = open !== -1 && i > open
      const cls = i === at ? 'here' : done(s) ? 'done' : ''
      return `<li class="${s.kind} ${cls}"><a href="#${s.id}" ${closed ? 'aria-disabled="true"' : ''} ${i === at ? 'aria-current="step"' : ''} title="${esc(s.title)}"><span>${esc(s.title)}</span></a></li>`
    })
    .join('')}</ol>`
}

/** @param {Step[]} steps @param {number} at @param {boolean} held */
export function navHtml(steps, at, held) {
  const next = steps[at + 1]
  const label = steps[at]?.kind === 'cover' ? 'Start' : next?.kind === 'plan' ? 'To the plan' : 'Next'
  return `${button('back', 'Back', at === 0 ? 'disabled' : '')}<span>${at === 0 ? '' : `${at} of ${steps.length - 1}`}</span>
${next === undefined ? '<i></i>' : button('next', label, `class="go" ${held ? 'disabled' : ''}`)}`
}

/** @type {Record<string, string>} */
const TROUBLE = {
  slow: 'Your saved answers have not loaded yet. What you answer now is added to them when they do.',
  lost: 'The connection to your saved answers was lost. Reload the page to go on.',
  unsaved: 'Your last answer could not be saved.',
  readonly:
    'You can take this tour, but not save it: ask its owner to make you a Contributor in the Share menu.',
  alone:
    'Nothing is saved here: open the tour on claude.ai, signed in, to keep your answers and talk to Claude.',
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
      : `<p>The pull request moved to <code>${esc(outdated.slice(0, 7))}</code> after this tour was written. ${isOwner ? button('update', 'Ask Claude to update the tour', 'class="quiet"') : 'Its owner can update it.'}</p>`,
  ].join('')
}

/**
 * Whether anyone is there to answer.
 * @param {boolean} watching @param {string} command
 */
export function watchHtml(watching, command) {
  return watching
    ? '<p class="on">Your Claude is watching this tour.</p>'
    : `<p class="off">No Claude is watching yet. Run <code>${esc(command)}</code> in your clone; what you write waits for it.</p>`
}

/**
 * One step's conversation.
 * @param {Message[]} said @param {boolean} waiting @param {boolean} watching
 */
export function threadHtml(said, waiting, watching) {
  const messages = said
    .filter(m => m.text !== '')
    .map(
      m => `<div class="said ${m.role}"><b>${m.role === 'claude' ? 'Claude' : 'You'}</b>${rich(m.text)}</div>`
    )
  if (waiting) {
    messages.push(
      `<p class="waiting" role="status">${watching ? 'Claude is reading the code to answer…' : 'Sent. It waits until your Claude is watching.'}</p>`
    )
  }
  return messages.join('')
}

/** The keys, in the help dialog. */
export function helpHtml() {
  const keys = [
    ['← →', 'the step before, the step after'],
    ['k', 'keep'],
    ['a', 'take the alternative'],
    ['c', 'something else'],
    ['i', 'show the code behind a landmark'],
    ['/', 'ask Claude about this step'],
    ['?', 'this list'],
  ]
  return `<h2>Keys</h2><dl>${keys.map(([k, what]) => `<dt><kbd>${k}</kbd></dt><dd>${what}</dd>`).join('')}</dl>${button('close-help', 'Close')}`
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
  if (step.kind === 'question') return questionHtml(step)
  return planHtml(data)
}

/** @param {TourData} data */
function coverHtml({ tour, options }) {
  const quiz = options.finalQuiz === 'off' ? [] : tour.quiz
  const list = (/** @type {string} */ title, /** @type {Array<[string, string]>} */ rows) =>
    rows.length === 0
      ? ''
      : `<section><h3>${title}</h3><ol>${rows.map(([id, text]) => `<li><a href="#${id}">${esc(text)}</a></li>`).join('')}</ol></section>`
  return `<p class="tag">About ${minutesOf(tour)} minutes</p>
<h2 tabindex="-1">What is in this tour</h2>
<p class="lead">${counted(tour.landmarks.length, 'landmark')} to read, ${counted(tour.decisions.length, 'decision')} to make${quiz.length === 0 ? '' : `, then ${counted(quiz.length, 'question')} on what you read`}. At the end you get a plan to act on.</p>
<div data-part="mode"></div>
<div class="agenda">
${list(
  'Landmarks',
  tour.landmarks.map(l => [`landmark-${l.id}`, l.title])
)}
${list(
  'Decisions',
  tour.decisions.map(d => [`decision-${d.key}`, d.title])
)}
</div>
<div data-part="people"></div>`
}

/** @param {Mode} mode */
export function modeHtml(mode) {
  return `<label class="check"><input type="checkbox" id="mode" ${mode === 'author' ? 'checked' : ''}> I am settling this change as its author</label>
<p class="hint">${
    mode === 'author'
      ? 'Your decisions are shown to everyone who takes the tour, and the plan is a prompt that carries them out.'
      : 'Your answers stay yours. The plan is a suggestion for your review, and only that you finished is shown.'
  }</p>`
}

/** @param {Record<string, { name: string }>} names @param {string} id */
export const nameOf = (names, id) => names[id]?.name || 'Someone'

/**
 * Who finished the tour, on this commit or an earlier one.
 * @param {SignOff[]} signOffs @param {Record<string, { name: string }>} names @param {string} headSha
 */
export function peopleHtml(signOffs, names, headSha) {
  if (signOffs.length === 0) return ''
  return `<h3>Taken by</h3><ul class="entries">${signOffs
    .map(
      s =>
        `<li>${esc(nameOf(names, s.id))}, as ${s.mode === 'author' ? 'the author' : 'a reviewer'}, on ${esc(String(s.at).slice(0, 10))}${s.headSha === headSha ? '' : ' (an earlier commit)'}</li>`
    )
    .join('')}</ul>`
}

/**
 * @param {import('./model.js').Landmark} l @param {TourData} data @param {(id: string) => string} draft
 */
function landmarkHtml(l, data, draft) {
  return `<article data-comment-target><p class="tag">${STAGE[l.stage]}</p>
<h2 tabindex="-1">${esc(l.title)}</h2>
<p class="lead">${inline(l.lead)}</p></article>
${l.scene === undefined ? '' : '<div class="frame" data-frame="scene"></div>'}
${l.micro === undefined ? '' : '<div class="frame" data-frame="micro"></div>'}
<div class="prose">${l.body.map(p => `<p>${inline(p)}</p>`).join('')}</div>
${
  l.code.length === 0
    ? ''
    : `<details id="code"><summary>The code behind it</summary>${
        l.literate.length === 0
          ? ''
          : `<div class="tabs" role="group" aria-label="How to show the code">${button('code', 'Explained', 'data-view="literate" aria-pressed="true"')}${button('code', 'Diff only', 'data-view="raw" aria-pressed="false"')}</div>`
      }<div data-code>${codeHtml(l, data.blobBase, l.literate.length === 0 ? 'raw' : 'literate')}</div></details>`
}
<div class="note">${box(`note-${l.id}`, 'Something you noticed, for the plan', draft(`note-${l.id}`))}</div>`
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

/** One chunk of the diff, its lines numbered on both sides. @param {{ path: string, diff: string }} chunk @param {string | null} blobBase */
export function chunkHtml({ path, diff }, blobBase) {
  const [header = '', ...lines] = diff.split('\n')
  const from = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(header)
  let old = Number(from?.[1] ?? 1)
  let now = Number(from?.[2] ?? 1)
  const name = fileHtml(path, blobBase, `#L${now}`)
  const rows = lines.map(line => {
    const mark = line[0]
    if (mark === '\\') return `<tr><td></td><td></td><td>${esc(line)}</td></tr>`
    const added = mark === '+'
    const removed = mark === '-'
    return `<tr${added ? ' class="add"' : removed ? ' class="del"' : ''}><td>${added ? '' : old++}</td><td>${removed ? '' : now++}</td><td>${esc(line)}</td></tr>`
  })
  return `<figure class="diff"><figcaption>${name} <span>${esc(header)}</span></figcaption><div class="scroll"><table>${rows.join('')}</table></div></figure>`
}

/** @param {import('./model.js').Decision} d @param {TourData} data @param {(id: string) => string} draft */
function decisionHtml(d, data, draft) {
  const at = `${d.anchor.path}:${d.anchor.line}`
  const link =
    data.blobBase === null
      ? esc(at)
      : `<a href="${esc(data.blobBase + d.anchor.path.split('/').map(encodeURIComponent).join('/'))}#L${d.anchor.line}">${esc(at)}</a>`
  return `<article data-comment-target><p class="tag">${CATEGORY[d.category]}</p>
<h2 tabindex="-1">${esc(d.title)}</h2>
<p class="lead">${inline(d.context)}</p></article>
<p class="hint">Explained at <a href="#landmark-${d.landmark}">${esc(data.tour.landmarks.find(l => l.id === d.landmark)?.title ?? '')}</a> · ${link}</p>
<div data-part="options"></div>
${
  d.tryIt === undefined
    ? ''
    : `<details><summary>Try it yourself</summary><ol>${d.tryIt.steps.map(s => `<li>${/[`]/.test(s) ? inline(s) : `<code>${esc(s)}</code>`}</li>`).join('')}</ol><p>Look at:</p><ul>${d.tryIt.look.map(s => `<li>${inline(s)}</li>`).join('')}</ul></details>`
}
<section class="other" data-part="other-box" hidden>
<h3>What would you rather have?</h3>
<div data-part="watch"></div>
<div data-part="thread"></div>
<div data-part="restatement"></div>
<div data-part="composer">${box(`other-${d.key}`, 'Your answer', draft(`other-${d.key}`))}
<div class="row" data-part="other-row"></div></div>
</section>`
}

/**
 * The three answers. Nothing is chosen until the reader chooses, and choosing again undoes it.
 * @param {import('./model.js').Decision} d @param {Pick | undefined} pick @param {string | null} shared what the author answered, for reference
 */
export function optionsHtml(d, pick, shared) {
  const option = (
    /** @type {Pick['pick']} */ side,
    /** @type {string} */ label,
    /** @type {string} */ text,
    /** @type {string} */ key
  ) =>
    `<button type="button" class="option" data-act="pick" data-pick="${side}" aria-pressed="${pick?.pick === side}"><kbd>${key}</kbd><strong>${esc(label)}</strong><span>${inline(text)}</span></button>`
  return `<div class="options">${option('keep', d.keep.label, d.keep.consequence, 'k')}${option('change', d.change.label, d.change.consequence, 'a')}${option('other', 'Something else', pick?.change?.what ?? 'Say what you would rather have, and Claude turns it into a change.', 'c')}</div>
${shared === null ? '' : `<p class="hint">For reference: ${esc(shared)}.</p>`}
${pickSettled(pick) ? `<p class="row">${button('undo', 'Undo', 'class="quiet"')}</p>` : ''}`
}

/** The buttons under the reader's own change. @param {boolean} talks whether Claude talks it through here @param {boolean} begun */
export function otherRowHtml(talks, begun) {
  return talks
    ? `${button('say', begun ? 'Send' : 'Talk it through', 'class="go"')}${begun ? button('enough', 'That is enough, restate it') : ''}${button('own-words', 'Use my words as they are', 'class="quiet"')}`
    : button('own-words', 'Use my words', 'class="go"')
}

/** @param {import('./model.js').Restatement | undefined} change */
export function restatementHtml(change) {
  if (change === undefined) return ''
  return `<div class="card"><h4>The change, for the plan</h4>
<label for="re-what">What changes</label><textarea id="re-what" rows="3">${esc(change.what)}</textarea>
<label for="re-where">Where, one place per line</label><textarea id="re-where" rows="2">${esc(change.where.join('\n'))}</textarea>
<label for="re-same">What stays the same</label><textarea id="re-same" rows="2">${esc(change.unchanged ?? '')}</textarea>
<div class="row">${button('approve', 'Put it in the plan', 'class="go"')}<span class="hint">Edit it here, or answer below to correct it.</span></div></div>`
}

/** @param {Extract<Step, { kind: 'question' }>} step */
function questionHtml({ question, title }) {
  return `<p class="tag">${title}</p><h2 tabindex="-1">${inline(question.question)}</h2><div data-part="answers"></div>`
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
        ? `<p class="lead">Right. ${inline(q.why)}</p>`
        : `<p class="lead">Not that one. <a href="#landmark-${q.landmark}">Look again at “${esc(landmark)}”</a>, then try another.</p>`
  }</div>`
}

/** @param {TourData} data */
function planHtml({ tour, blobBase }) {
  return `<p class="tag">The plan</p><h2 tabindex="-1">What you settled</h2>
<div data-part="plan"></div>
${
  tour.notToured.length === 0
    ? ''
    : `<details><summary>What the tour left out</summary><ul>${tour.notToured.map(n => `<li>${esc(n.title)}: ${n.paths.map(p => fileHtml(p, blobBase)).join(', ')}</li>`).join('')}</ul></details>`
}
<div data-part="handoff"></div>`
}

/** @param {TourData} data @param {ReaderState} state */
export function planListHtml({ tour }, state) {
  const { kept, changes, notes } = planOf(tour, state)
  const list = (/** @type {string} */ title, /** @type {string[]} */ rows) =>
    rows.length === 0
      ? ''
      : `<h3>${title}</h3><ul class="entries">${rows.map(r => `<li>${r}</li>`).join('')}</ul>`
  return (
    list(
      'To change',
      changes.map(
        ({ decision: d, change }) =>
          `<a href="#decision-${d.key}">${esc(d.title)}</a><p>${inline(change.what)}</p><p class="hint">${esc(change.where.join(', '))}${change.unchanged ? ` · stays the same: ${inline(change.unchanged)}` : ''}</p>`
      )
    ) +
    list(
      'Kept',
      kept.map(d => `<a href="#decision-${d.key}">${esc(d.title)}</a> ${esc(d.keep.label)}`)
    ) +
    list(
      'Your notes',
      notes.map(n => `<a href="#landmark-${n.landmark.id}">${esc(n.landmark.title)}</a><p>${esc(n.text)}</p>`)
    )
  )
}

/**
 * Confirming the plan, and what to do with it once confirmed.
 * @param {TourData} data
 * @param {{ state: ReaderState, mode: Mode, author: import('./model.js').AuthorAnswers | null, live: boolean, watching: boolean, command: string, said: Message[], waiting: boolean }} at
 */
export function handoffHtml(data, { state, mode, author, live, watching, command, said, waiting }) {
  const { finished } = state
  const { changes } = planOf(data.tour, state)
  const current =
    finished?.headSha === data.tour.headSha && finished.basis === planBasis(data.tour, state, mode)
  if (!current) {
    return `<p class="lead">${finished?.headSha === data.tour.headSha ? 'You changed something after confirming. Confirm the plan again to use it.' : mode === 'author' ? 'Confirming writes the prompt that carries it out, and shows your decisions to everyone who takes the tour.' : 'Confirming writes a suggestion for your review, and shows that you finished the tour.'}</p>
<p class="row">${button('confirm', 'Confirm the plan', 'class="go"')}</p>`
  }
  const settling = mode === 'author'
  const text = settling ? authorPrompt(data, state) : reviewSuggestion(data, state, author)
  const copy = button('copy', settling ? 'Copy the prompt' : 'Copy the suggestion')
  const written = `<details><summary>${settling ? 'The prompt' : 'The suggestion'}</summary><pre id="plan-text">${esc(text)}</pre></details>`
  if (live && finished.filed !== true) {
    return `<p class="lead">The plan could not be saved, so your Claude does not have it. Try again, or copy it.</p>
<p class="row">${button('confirm', 'Confirm the plan', 'class="go"')}${copy}</p>
${written}`
  }
  // Asked once for each confirmed plan: a plan confirmed later, or on a later commit, is another one.
  const applied = said.some(m => m.kind === 'apply' && m.at >= finished.at)
  const next =
    mode === 'author'
      ? changes.length === 0
        ? 'You kept everything, so there is nothing to carry out.'
        : 'Claude can make these changes in your clone. It runs the project checks, and commits nothing without asking.'
      : data.tour.pr.number === null || changes.length === 0
        ? 'Copy the suggestion into your review.'
        : 'Your Claude puts each change request on its line in your pending review, where you send it, or not, with your verdict.'
  return `<p class="lead">Confirmed. ${next}</p>
${live ? watchHtml(watching, command) : ''}
<p class="row">${live && settling && changes.length > 0 && !applied ? button('apply', 'Ask Claude to make the changes', 'class="go"') : ''}${copy}</p>
<div>${threadHtml(said, waiting, watching)}</div>
${written}`
}
