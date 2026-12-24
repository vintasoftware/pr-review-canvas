// @ts-check
// What a tour is made of and what a reader's answers add up to: the steps, what is settled, the
// conversation, and the plan. Nothing here draws, saves, or talks to the artifact.
/** @typedef {import('../../src/tour/page.js').TourPageData} TourData */
/** @typedef {import('../../src/contract/tour.js').Landmark} Landmark */
/** @typedef {import('../../src/contract/tour.js').Decision} Decision */
/** @typedef {import('../../src/contract/tour.js').QuizQuestion} QuizQuestion */
/** @typedef {import('../../src/contract/tour.js').TourPlan} TourPlan */
/** @typedef {'author' | 'reviewer'} Mode */
/** @typedef {{ what: string, where: string[], unchanged?: string }} Restatement */
/**
 * A reader's answer to one decision. `other` is settled once it has the restatement the reader approved.
 * @typedef {{ pick: 'keep' | 'change' | 'other', asked: string, change?: Restatement }} Pick
 */
/**
 * What one reader has done, saved in their own part of the artifact's database. It outlives the tour
 * it was done on, since a later commit's tour is a new version of the same artifact, so each piece
 * keeps what it was about (`askedOf`) and counts only while the tour still asks that.
 * @typedef {object} ReaderState
 * @property {Mode} [mode] chosen on the cover
 * @property {Record<string, Pick>} picks
 * @property {Record<string, { asked: string, chosen: number[] }>} quiz the options tried, in order
 * @property {Record<string, { asked: string, text: string }>} notes by landmark
 * @property {Record<string, string>} seen each landmark marked as viewed, and its text then
 * @property {string[]} heard the answers read, by their ids
 * @property {{ at: string, headSha: string, basis: string, filed?: boolean }} [finished] `filed` once the session was sent it
 * @property {string} [bell] the comment thread that wakes the reader's session
 */
/**
 * One message between the reader and their Claude. `place` is the step it is about, and `asked`, on a
 * reader's message, what that step asked.
 * @typedef {object} Message
 * @property {string} id
 * @property {string} place
 * @property {string} [asked]
 * @property {'reader' | 'claude'} role
 * @property {'question' | 'change' | 'enough' | 'finish' | 'apply' | 'update' | 'answer'} kind
 * @property {string} text
 * @property {string} at
 * @property {'waiting' | 'reading' | 'done'} [status] on a reader's message: `reading` once the session took it
 * @property {boolean} [withdrawn] on a reader's message they are taking back
 * @property {string} [headSha] on a reader's message: the commit the tour was of
 * @property {string} [replyTo] on Claude's: the message it answers
 * @property {Restatement} [change] on Claude's: the reader's change in its own words
 */
/**
 * @typedef {{ kind: 'cover', id: 'cover', title: string } | { kind: 'plan', id: 'plan', title: string }
 *   | { kind: 'landmark', id: string, title: string, landmark: Landmark }
 *   | { kind: 'decision', id: string, title: string, decision: Decision }
 *   | { kind: 'question', id: string, title: string, question: QuizQuestion }} Step
 */

/** @returns {ReaderState} */
export function freshState() {
  return { picks: {}, quiz: {}, notes: {}, seen: {}, heard: [] }
}

/**
 * The saved document as a state: a part that was not saved yet is empty.
 * @param {Record<string, unknown> | undefined} saved
 * @returns {ReaderState}
 */
export function readState(saved) {
  const state = /** @type {ReaderState} */ ({ ...freshState(), ...structuredClone(saved ?? {}) })
  return state
}

/**
 * The steps in order. A step's id is its address: the page shows it at `#<id>`.
 * @param {TourData} data
 * @returns {Step[]}
 */
export function buildSteps({ tour, options }) {
  return [
    { kind: 'cover', id: 'cover', title: 'Overview' },
    ...tour.landmarks.map(l => /** @type {Step} */ ({
      kind: 'landmark',
      id: `landmark-${l.id}`,
      title: l.title,
      landmark: l,
    })),
    ...tour.decisions.map(d => /** @type {Step} */ ({
      kind: 'decision',
      id: `decision-${d.key}`,
      title: d.title,
      decision: d,
    })),
    ...(options.finalQuiz === 'off'
      ? []
      : tour.quiz.map(q => /** @type {Step} */ ({
          kind: 'question',
          id: `question-${q.id}`,
          title: q.question,
          question: q,
        }))),
    { kind: 'plan', id: 'plan', title: 'The plan' },
  ]
}

/** @param {Decision} d */
export function askedOf(d) {
  return `${d.title}\n${d.anchor.path}`
}

/** What a step asks, the same on a later tour only when it asks the same. @param {Step} step */
export function stepAsks(step) {
  if (step.kind === 'landmark') return step.landmark.title
  if (step.kind === 'decision') return askedOf(step.decision)
  // The overview and the plan are the same steps in every tour.
  return step.kind === 'question' ? step.question.question : ''
}

/** What the reader has viewed: a landmark whose words an update changed is new to them. @param {Landmark} l */
export const viewedAs = l => [l.title, l.lead, ...l.body].join('\n')

/** @param {ReaderState} state @param {Landmark} l */
export function noteOf(state, l) {
  const note = state.notes[l.id]
  return note?.asked === l.title ? note.text : ''
}

/**
 * @param {ReaderState} state
 * @param {Decision} d
 * @returns {Pick | undefined}
 */
export function pickOf(state, d) {
  const pick = state.picks[d.key]
  return pick?.asked === askedOf(d) ? pick : undefined
}

/** @param {Pick | undefined} pick */
export function pickSettled(pick) {
  return pick !== undefined && (pick.pick !== 'other' || pick.change !== undefined)
}

/**
 * The options tried on a question, and whether the last one was right.
 * @param {ReaderState} state
 * @param {QuizQuestion} q
 */
export function answerOf(state, q) {
  const saved = state.quiz[q.id]
  const chosen = saved?.asked === q.question ? saved.chosen : []
  return { chosen, right: chosen.at(-1) === q.answer }
}

/**
 * A decision holds the way until it is settled; a question only where the project requires the quiz.
 * @param {Step} step
 * @param {ReaderState} state
 * @param {TourData['options']} options
 */
export function stepSettled(step, state, options) {
  if (step.kind === 'decision') return pickSettled(pickOf(state, step.decision))
  if (step.kind === 'question')
    return options.finalQuiz !== 'required' || answerOf(state, step.question).right
  return true
}

/**
 * How far the reader is with a step, as the list of steps marks it: `done` once it is read, settled,
 * answered right, or confirmed, and `wrong` while the last answer to a question was not the right one.
 * @param {Step} step
 * @param {ReaderState} state
 * @param {TourData['tour']} tour
 * @returns {'done' | 'wrong' | 'open'}
 */
export function progressOf(step, state, tour) {
  if (step.kind === 'landmark')
    return state.seen[step.landmark.id] === viewedAs(step.landmark) ? 'done' : 'open'
  if (step.kind === 'decision') return pickSettled(pickOf(state, step.decision)) ? 'done' : 'open'
  if (step.kind === 'question') {
    const { chosen, right } = answerOf(state, step.question)
    return right ? 'done' : chosen.length > 0 ? 'wrong' : 'open'
  }
  return step.kind === 'plan' && state.finished?.headSha === tour.headSha ? 'done' : 'open'
}

/**
 * The first step before `i` that holds the way, or -1 when `i` is open.
 * @param {Step[]} steps
 * @param {number} i
 * @param {ReaderState} state
 * @param {TourData['options']} options
 */
export function blockedBy(steps, i, state, options) {
  return steps.findIndex((step, at) => at < i && !stepSettled(step, state, options))
}

/**
 * How the reader takes the tour: as they said on the cover, else as the author when the change and
 * the artifact are both theirs.
 * @param {ReaderState} state
 * @param {TourData['options']} options
 * @param {boolean} isOwner
 * @returns {Mode}
 */
export function modeOf(state, options, isOwner) {
  return state.mode ?? (isOwner && options.ownChange ? 'author' : 'reviewer')
}

/** @param {TourData['tour']} tour about how many minutes it takes */
export function minutesOf(tour) {
  const minutes = tour.landmarks.length * 1.2 + tour.decisions.length * 0.8 + tour.quiz.length * 0.4
  return Math.max(3, Math.round(minutes))
}

/** @param {number} n @param {string} word */
export function counted(n, word) {
  return `${n} ${word}${n === 1 ? '' : 's'}`
}

// ---- the conversation -------------------------------------------------------------------------

/**
 * What the reader wrote on one step, oldest first, each with its answers. The page and the session
 * each stamp their own clock, so an answer sits by what it answers, not where its time puts it.
 * @param {readonly Message[]} messages
 * @param {string} place
 * @param {string} asks
 */
export function thread(messages, place, asks) {
  const inOrder = [...messages].sort((a, b) => a.at.localeCompare(b.at))
  return inOrder
    .filter(m => m.role === 'reader' && m.place === place && m.asked === asks)
    .flatMap(m => [m, ...inOrder.filter(s => s.role === 'claude' && s.replyTo === m.id)])
}

/**
 * The reader's messages nobody answered yet.
 * @param {readonly Message[]} messages
 */
export function waitingOf(messages) {
  const answered = new Set(messages.map(m => m.replyTo))
  return messages.filter(
    m => m.role === 'reader' && (m.status === 'waiting' || m.status === 'reading') && !answered.has(m.id)
  )
}

/**
 * What came of the plan as it was last confirmed: what the page asked for since, and the answers. An
 * earlier plan's stay in the conversation, and say nothing of this one.
 * @param {readonly Message[]} said the plan's thread
 * @param {ReaderState['finished']} finished
 */
export function outcomeOf(said, finished) {
  const asked = said.filter(
    m => (m.kind === 'finish' || m.kind === 'apply') && finished !== undefined && m.at >= finished.at
  )
  return said.filter(m => asked.some(a => a === m || a.id === m.replyTo))
}

/**
 * One step's conversation in short: how much was said, whether an answer is due, and whether one is
 * there that was not read. Null where nothing was said.
 * @param {readonly Message[]} messages
 * @param {Step} step
 * @param {TourData['tour']} tour
 * @param {ReaderState} state
 */
export function threadState(messages, step, tour, state) {
  const said = thread(messages, step.id, stepAsks(step))
  if (said.length === 0) return null
  return {
    count: said.filter(m => m.text !== '').length,
    waiting: waitingOf(said).length > 0,
    unread: said.some(m => m.role === 'claude' && !state.heard.includes(m.id)),
  }
}

/**
 * The restatement waiting for the reader's word: Claude's latest, unless they have written since.
 * @param {readonly Message[]} said one step's thread
 */
export function openRestatement(said) {
  const last = said.at(-1)
  return last?.role === 'claude' ? last.change : undefined
}

/**
 * The reader's own words as the change, for when they would rather not talk it through.
 * @param {readonly Message[]} said
 * @param {string} draft
 * @param {Decision} d
 * @returns {Restatement | null}
 */
export function ownWords(said, draft, d) {
  const words = [
    ...said.filter(m => m.role === 'reader' && m.kind === 'change').map(m => m.text),
    draft.trim(),
  ]
  const what = words.filter(w => w !== '').join('\n')
  return what === '' ? null : { what, where: [`${d.anchor.path}:${d.anchor.line}`] }
}

// ---- the plan ---------------------------------------------------------------------------------

/** @param {Decision} d @returns {Restatement} the tour's alternative, as the change it asks for */
function alternative(d) {
  return { what: `${d.change.label}. ${d.change.good}`, where: [`${d.anchor.path}:${d.anchor.line}`] }
}

/**
 * What the settled answers add up to.
 * @param {TourData['tour']} tour
 * @param {ReaderState} state
 */
export function planOf(tour, state) {
  /** @type {Decision[]} */
  const kept = []
  /** @type {Array<{ decision: Decision, change: Restatement }>} */
  const changes = []
  for (const decision of tour.decisions) {
    const pick = pickOf(state, decision)
    if (pick?.pick === 'keep') kept.push(decision)
    else if (pick?.pick === 'change') changes.push({ decision, change: alternative(decision) })
    else if (pick?.change !== undefined) changes.push({ decision, change: pick.change })
  }
  const notes = tour.landmarks.flatMap(landmark => {
    const text = noteOf(state, landmark).trim()
    return text === '' ? [] : [{ landmark, text }]
  })
  return { kept, changes, notes }
}

/**
 * The plan summed up, kept when it is confirmed, so an answer changed after shows as a plan to
 * confirm again.
 * @param {TourData['tour']} tour
 * @param {ReaderState} state
 * @param {Mode} mode
 */
export function planBasis(tour, state, mode) {
  const { kept, changes, notes } = planOf(tour, state)
  return JSON.stringify([
    mode,
    kept.map(d => d.key),
    // One by one: the database gives an object's keys back in an order of its own.
    changes.map(c => [c.decision.key, c.change.what, c.change.where, c.change.unchanged ?? '']),
    notes.map(n => [n.landmark.id, n.text]),
  ])
}

/** @param {Restatement} change @param {string} indent */
function changeLines(change, indent) {
  return [
    `${indent}What: ${change.what}`,
    `${indent}Where: ${change.where.join(', ')}`,
    ...(change.unchanged ? [`${indent}Stays the same: ${change.unchanged}`] : []),
  ]
}

/** What the forge calls the change, for short; local work has no pull request. @param {TourData['tour']['pr']} pr */
export function changeWord({ number, url }) {
  if (number === null) return 'change'
  return url.includes('/-/merge_requests/') ? 'MR' : 'PR'
}

/** The change in a heading: a pull request by its number, and local work by its title. @param {TourData} data */
const named = ({ tour: { pr } }) => (pr.number === null ? `“${pr.title}”` : `${changeWord(pr)} #${pr.number}`)

/** @param {TourData} data */
function headLines({ tour, key }) {
  return [
    `Change: ${tour.pr.title} (${tour.repo.owner}/${tour.repo.name}, head ${tour.headSha.slice(0, 7)}).`,
    `Tour: ${key}`,
  ]
}

/**
 * The author's plan as a prompt: the intent, what to respect, the decisions kept, and the changes.
 * @param {TourData} data
 * @param {ReaderState} state
 */
export function authorPrompt(data, state) {
  const { tour, key } = data
  const { kept, changes, notes } = planOf(tour, state)
  const world = tour.landmarks.find(l => l.stage === 'world')
  const respect = tour.landmarks.find(l => l.stage === 'respect')
  return [
    `# ${changes.length > 0 ? 'Re-implement' : 'Keep'} ${named(data)} as the tour settled it`,
    '',
    ...headLines(data),
    ...(world === undefined ? [] : ['', '## Intent', world.lead, ...world.body]),
    ...(respect === undefined ? [] : ['', '## What a change must respect', respect.lead, ...respect.body]),
    '',
    '## The change, landmark by landmark',
    ...tour.landmarks.map(l => {
      const paths = [...new Set(l.code.map(c => c.path))]
      return `- ${l.title}: ${l.lead}${paths.length === 0 ? '' : ` (${paths.join(', ')})`}`
    }),
    '',
    '## Decisions kept (do not reopen)',
    ...(kept.length === 0 ? ['- none'] : []),
    ...kept.flatMap(d => [
      `- ${d.key}: ${d.keep.label} (${d.anchor.path}:${d.anchor.line})`,
      `  The question was: ${d.title} ${d.context}`,
    ]),
    ...(changes.length === 0 ? [] : ['', '## Changes to make']),
    ...changes.flatMap(({ decision, change }, i) => [
      `${i + 1}. ${decision.title}`,
      ...changeLines(change, '   '),
    ]),
    ...noteLines(notes),
    // What follows the changes: with every decision kept there is nothing to check or to tour again.
    ...(changes.length === 0
      ? []
      : [
          '',
          '## Then',
          tour.guide === null
            ? '- Run the project checks.'
            : `- Run the project checks, as the guide (${tour.guide}, "The agent may run") names them.`,
          `- Run /pr-tour ${key} again: the answers carry onto the decisions that still stand.`,
        ]),
  ].join('\n')
}

/** @param {ReturnType<typeof planOf>['notes']} notes */
function noteLines(notes) {
  return notes.length === 0
    ? []
    : ['', '## Notes left while reading', ...notes.map(n => `- On "${n.landmark.title}": ${n.text}`)]
}

/**
 * What the author shared, and the name claude.ai has for whoever shared it: anyone who can sign off
 * may say they are the author, so the reader is told who did.
 * @typedef {{ name: string, picks: Record<string, Pick> }} AuthorAnswers
 */

/** @param {AuthorAnswers | null} author @param {Decision} d */
export function answerLine(author, d) {
  const pick = author === null ? undefined : pickOf({ ...freshState(), picks: author.picks }, d)
  if (author === null || pick === undefined) return null
  const who = `${author.name}, as the author,`
  if (pick.pick === 'keep') return `${who} kept it`
  if (pick.pick === 'change') return `${who} asked for the alternative`
  return `${who} asked for something else: ${pick.change?.what ?? ''}`
}

/**
 * A reviewer's plan as a suggestion for their review: each decision with their answer beside the
 * author's, their notes, and the changes they ask for. Nothing of the quiz.
 * @param {TourData} data
 * @param {ReaderState} state
 * @param {AuthorAnswers | null} author
 */
export function reviewSuggestion(data, state, author) {
  const { tour } = data
  const { kept, changes, notes } = planOf(tour, state)
  /** @param {Decision} d */
  const beside = d => {
    const line = answerLine(author, d)
    return line === null ? '' : ` (${line})`
  }
  return [
    `# Review of ${named(data)} from its tour`,
    '',
    ...headLines(data),
    '',
    '## Decisions',
    ...kept.map(d => `- ${d.title} Keep: ${d.keep.label}${beside(d)}.`),
    ...changes.flatMap(({ decision, change }) => [
      `- ${decision.title} Change${beside(decision)}.`,
      ...changeLines(change, '  '),
    ]),
    ...noteLines(notes),
    '',
    '## Verdict',
    changes.length === 0
      ? '- Nothing to change from the tour; the verdict is yours.'
      : `- ${counted(changes.length, 'change')} requested above.`,
  ].join('\n')
}

/**
 * The confirmed plan as `pr-review tour finish` reads it.
 * @param {TourData} data
 * @param {ReaderState} state
 * @param {Mode} mode
 * @param {string} at
 * @param {AuthorAnswers | null} author
 * @returns {TourPlan}
 */
export function planDoc(data, state, mode, at, author) {
  const { tour } = data
  const { kept, changes } = planOf(tour, state)
  return {
    repo: `${tour.repo.owner}/${tour.repo.name}`,
    number: tour.pr.number,
    headSha: tour.headSha,
    mergeBaseSha: tour.mergeBaseSha,
    mode,
    at,
    kept: kept.length,
    text: mode === 'author' ? authorPrompt(data, state) : reviewSuggestion(data, state, author),
    changes: changes.map(({ decision, change }) => ({
      key: decision.key,
      path: decision.anchor.path,
      line: decision.anchor.line,
      comment: [`**Change requested in the tour:** ${decision.title}`, ...changeLines(change, '')].join(
        '\n\n'
      ),
    })),
  }
}

/**
 * A reader's sign-off, which everyone the artifact is shared with can read: that they finished, on
 * which commit, and, for the author alone, what they decided. Nothing of the quiz or the notes.
 * @param {TourData['tour']} tour
 * @param {ReaderState} state
 * @param {Mode} mode
 * @param {string} at
 */
export function signOff(tour, state, mode, at) {
  const picks = Object.fromEntries(
    tour.decisions.flatMap(d => {
      const pick = pickOf(state, d)
      return pick === undefined || !pickSettled(pick) ? [] : [[d.key, pick]]
    })
  )
  return { headSha: tour.headSha, mode, at, ...(mode === 'author' ? { picks } : {}) }
}
