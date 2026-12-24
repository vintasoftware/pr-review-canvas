// Checks a tour model against the context it was prepared with: the schema, the caps measured on
// the text a reader sees, the landmark order, the budget, and every reference into the diff.
import type { FileEntry } from '../contract/review-artifact.js'
import {
  budgetLimits,
  type TourBudget,
  type TourCaps,
  type TourContext,
  type TourModel,
  TOUR_LIMITS,
  type TourValidationError,
  type TourValidationReport,
  tourModelSchema,
} from '../contract/tour.js'
import { hunkForLine } from '../git/patch-lines.js'
import { visibleLength } from '../review/text-length.js'
import { sceneProblems, sceneTechnique } from './validate-scene.js'

export interface TourValidationInput {
  files: readonly FileEntry[]
  /** Each file's patch by its key, without the hunk labels; a code chunk's lines must be in it. */
  patches?: Readonly<Record<string, string>> | undefined
  caps: TourCaps
  budget: TourBudget
  categories: TourContext['categories']
  stateRequired: boolean
  options: TourContext['options']
}

/**
 * The lines of a chunk's diff the patch does not have, by their number in the chunk: a chunk is
 * copied from the patch, never retyped. The header is not compared, since a trimmed chunk counts
 * its own lines.
 */
export function chunkLinesOutsidePatch(diff: string, patch: string): number[] {
  const lines = new Set(patch.split('\n'))
  return diff
    .split('\n')
    .slice(1)
    .flatMap((line, i) => (lines.has(line) ? [] : [i + 2]))
}

export type TourValidationResult = TourValidationReport & { output: TourModel | null }

function formatIssuePath(segments: PropertyKey[]): string {
  return segments.length === 0 ? '(root)' : segments.map(String).join('.')
}

export function validateTourModel(raw: unknown, input: TourValidationInput): TourValidationResult {
  const errors: TourValidationError[] = []
  const parsed = tourModelSchema(input.caps).safeParse(raw)
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      errors.push({
        code: 'SCHEMA',
        where: formatIssuePath(issue.path),
        message: `${formatIssuePath(issue.path)}: ${issue.message}`,
      })
    }
    return { ok: false, errors, output: null }
  }
  const model = parsed.data
  const caps = input.caps
  const tooLong = (where: string, text: string, cap: number) => {
    const n = visibleLength(text)
    if (n > cap)
      errors.push({ code: 'TEXT_TOO_LONG', where, message: `${where}: ${n} visible chars, cap ${cap}` })
  }
  // Titles, side labels, and not-toured lines are drawn as written: backticks there
  // show as backticks.
  const plain = (where: string, text: string) => {
    if (text.includes('`'))
      errors.push({
        code: 'MARKUP_IN_PLAIN_TEXT',
        where,
        message: `${where}: backticks show as written here; this text is plain, so name the code without them`,
      })
  }
  const byPath = new Map(input.files.map(f => [f.path, f]))
  /** Code the reader is shown as the diff's: a file of the diff, and lines its patch has. */
  const excerpt = (where: string, c: { path: string; diff: string }) => {
    const file = byPath.get(c.path)
    if (file === undefined)
      errors.push({ code: 'PATH_UNKNOWN', where, message: `${where}: ${c.path} is not in the diff` })
    if (!/^@@ /.test(c.diff)) {
      errors.push({
        code: 'CHUNK_UNKNOWN',
        where,
        message: `${where}: a code chunk starts with its @@ header`,
      })
      return
    }
    const patch = input.patches?.[file?.key ?? '']
    const outside = patch === undefined ? [] : chunkLinesOutsidePatch(c.diff, patch)
    if (outside.length > 0)
      errors.push({
        code: 'CHUNK_UNKNOWN',
        where,
        message: `${where}: line${outside.length === 1 ? '' : 's'} ${outside.slice(0, 5).join(', ')} of the chunk ${outside.length === 1 ? 'is' : 'are'} not in the patch of ${c.path}; copy chunks with \`pr-review tour hunk\`, never by hand`,
      })
  }
  const ids = new Set<string>()
  const dup = (kind: string, id: string, where: string) => {
    const key = `${kind}:${id}`
    if (ids.has(key))
      errors.push({ code: 'ID_DUPLICATE', where, message: `${where}: ${kind} "${id}" appears twice` })
    ids.add(key)
  }

  // Landmarks: order, texts, code, literate, scenes.
  const stages = model.landmarks.map(l => l.stage)
  const last = stages.length - 1
  if (stages[0] !== 'background' || stages[1] !== 'world' || stages[last] !== 'respect') {
    errors.push({
      code: 'LANDMARK_ORDER',
      where: 'landmarks',
      message: 'landmarks: the first is the background, the second the world, the last what to respect',
    })
  }
  if (
    stages.slice(2, last).some(s => s !== 'why') ||
    stages.filter(s => s === 'background').length > 1 ||
    stages.filter(s => s === 'world').length > 1 ||
    stages.filter(s => s === 'respect').length > 1
  ) {
    errors.push({
      code: 'LANDMARK_ORDER',
      where: 'landmarks',
      message:
        'landmarks: between the world and the respect landmark every landmark is a why, and each of the other three appears once',
    })
  }
  // Only why landmarks are budgeted; a state landmark never counts.
  const whys = model.landmarks.filter(l => l.state !== true && l.stage === 'why').length
  const { why, whyMax } = input.budget
  if (whys > whyMax) {
    errors.push({
      code: 'LANDMARK_BUDGET',
      where: 'landmarks',
      message: `landmarks: ${whys} why landmarks, ceiling ${whyMax}; merge the two most closely related into one`,
    })
  } else if (whys > why + 1 || (whys === why + 1 && model.overBudget === undefined)) {
    errors.push({
      code: 'LANDMARK_BUDGET',
      where: 'landmarks',
      message: `landmarks: ${whys} why landmarks, budget ${why}; one more needs "overBudget" saying why, and more than one is never allowed`,
    })
  }
  if (model.overBudget !== undefined) tooLong('overBudget', model.overBudget, caps.overBudget)
  // Questions follow every landmark written, the state landmark included: a reader read it too.
  const limits = budgetLimits(input.budget, model.landmarks.length, whys)
  if (input.stateRequired && !model.landmarks.some(l => l.state === true)) {
    errors.push({
      code: 'STATE_LANDMARK_MISSING',
      where: 'landmarks',
      message:
        'landmarks: the change touches stored data, so one landmark is the state landmark ("state": true)',
    })
  }
  let micros = 0
  const techniques = new Map<string, number[]>()
  model.landmarks.forEach((l, i) => {
    const where = `landmarks.${i}`
    dup('landmark', l.id, where)
    tooLong(`${where}.title`, l.title, caps.landmarkTitle)
    plain(`${where}.title`, l.title)
    tooLong(`${where}.lead`, l.lead, caps.lead)
    l.body.forEach((p, j) => tooLong(`${where}.body.${j}`, p, caps.paragraph))
    l.code.forEach((c, j) => excerpt(`${where}.code.${j}`, c))
    l.literate.forEach((b, j) => {
      if (typeof b === 'string') tooLong(`${where}.literate.${j}`, b, caps.paragraph)
      else if ('chunk' in b) {
        if (b.chunk >= l.code.length)
          errors.push({
            code: 'CHUNK_UNKNOWN',
            where: `${where}.literate.${j}`,
            message: `${where}.literate.${j}: chunk ${b.chunk} but the landmark has ${l.code.length} code chunks`,
          })
      } else excerpt(`${where}.literate.${j}`, b)
    })
    if (typeof l.scene !== 'string' && (l.stage === 'background' || typeof l.micro !== 'string')) {
      errors.push({
        code: 'PICTURE_MISSING',
        where,
        message:
          l.stage === 'background'
            ? `${where}: the background has no scene; write <scenes>/${l.id}.scene.html`
            : `${where}: no picture; write <scenes>/${l.id}.scene.html, or <scenes>/${l.id}.micro.html to stand in for it`,
      })
    }
    if (typeof l.scene === 'string') {
      for (const problem of sceneProblems(l.scene)) {
        errors.push({ code: 'SCENE_INVALID', where: `${where}.scene`, message: `${where}.scene: ${problem}` })
      }
      const technique = sceneTechnique(l.scene)
      if (technique === null) {
        errors.push({
          code: 'SCENE_INVALID',
          where: `${where}.scene`,
          message: `${where}.scene: names no technique; put data-technique on its root, such as <div class="scene" data-technique="sequence"> (a slug: the scene guide lists them, and a new one is fine)`,
        })
      } else {
        techniques.set(technique, [...(techniques.get(technique) ?? []), i])
      }
    }
    if (typeof l.micro === 'string') {
      micros += 1
      if (!input.options.microWorld) {
        errors.push({
          code: 'MICRO_LIMIT',
          where: `${where}.micro`,
          message: `${where}.micro: micro-worlds are off for this project`,
        })
      }
      for (const problem of sceneProblems(l.micro, { interactive: true })) {
        errors.push({ code: 'MICRO_INVALID', where: `${where}.micro`, message: `${where}.micro: ${problem}` })
      }
    }
  })
  if (micros > TOUR_LIMITS.microWorlds)
    errors.push({
      code: 'MICRO_LIMIT',
      where: 'landmarks',
      message: `landmarks: ${micros} micro-worlds; a tour has at most ${TOUR_LIMITS.microWorlds}`,
    })
  for (const [technique, at] of techniques) {
    if (at.length > TOUR_LIMITS.sceneTechniqueRepeats)
      errors.push({
        code: 'SCENE_REPEATED',
        where: 'landmarks',
        message: `${at.map(i => `landmarks.${i}`).join(', ')}: ${at.length} scenes draw "${technique}"; at most ${TOUR_LIMITS.sceneTechniqueRepeats} share a technique, so pick another picture for the idea`,
      })
  }

  // Decisions.
  if (model.decisions.length > limits.decisions) {
    errors.push({
      code: 'DECISION_BUDGET',
      where: 'decisions',
      message: `decisions: ${model.decisions.length} decisions, budget ${limits.decisions} (one more than the why landmarks, at most ${input.budget.decisions})`,
    })
  }
  const landmarkOf = new Map(model.landmarks.map(l => [l.id, l]))
  model.decisions.forEach((d, i) => {
    const where = `decisions.${i}`
    dup('decision', d.key, where)
    tooLong(`${where}.title`, d.title, caps.decisionTitle)
    plain(`${where}.title`, d.title)
    tooLong(`${where}.context`, d.context, caps.context)
    for (const side of ['keep', 'change'] as const) {
      tooLong(`${where}.${side}.label`, d[side].label, caps.sideLabel)
      plain(`${where}.${side}.label`, d[side].label)
      tooLong(`${where}.${side}.good`, d[side].good, caps.tradeOff)
      tooLong(`${where}.${side}.bad`, d[side].bad ?? '', caps.tradeOff)
    }
    const landmark = landmarkOf.get(d.landmark)
    if (landmark === undefined || (landmark.stage !== 'why' && landmark.stage !== 'respect')) {
      errors.push({
        code: 'LANDMARK_UNKNOWN',
        where,
        message: `${where}: landmark "${d.landmark}" is not a why or respect landmark of this tour`,
      })
    }
    if (!input.categories.includes(d.category)) {
      errors.push({
        code: 'CATEGORY_OFF',
        where,
        message: `${where}: category "${d.category}" is off for this project`,
      })
    }
    const file = byPath.get(d.anchor.path)
    if (file === undefined) {
      errors.push({
        code: 'ANCHOR_OUTSIDE_DIFF',
        where,
        message: `${where}: anchor ${d.anchor.path} is not in the diff`,
      })
    } else if (hunkForLine(file.hunks, 'new', d.anchor.line) === null) {
      errors.push({
        code: 'ANCHOR_OUTSIDE_DIFF',
        where,
        message: `${where}: anchor ${d.anchor.path}:${d.anchor.line} is outside every hunk of the file`,
      })
    }
    if (d.tryIt !== undefined) {
      d.tryIt.steps.forEach((s, j) => tooLong(`${where}.tryIt.steps.${j}`, s, caps.tryItLine))
      d.tryIt.look.forEach((s, j) => tooLong(`${where}.tryIt.look.${j}`, s, caps.tryItLine))
      if (!input.options.tryIt) {
        errors.push({
          code: 'TRY_IT_UNVERIFIED',
          where: `${where}.tryIt`,
          message: `${where}.tryIt: try-it recipes are off for this project`,
        })
      } else if (!d.tryIt.verified) {
        errors.push({
          code: 'TRY_IT_UNVERIFIED',
          where: `${where}.tryIt`,
          message: `${where}.tryIt: run the recipe and set verified to true, or leave the recipe out`,
        })
      }
    }
  })

  // Quiz.
  if (model.quiz.length > limits.quiz) {
    errors.push({
      code: 'QUIZ_BUDGET',
      where: 'quiz',
      message: `quiz: ${model.quiz.length} questions, budget ${limits.quiz} (one fewer than the landmarks, at least 2, at most ${input.budget.quiz})`,
    })
  }
  model.quiz.forEach((q, i) => {
    const where = `quiz.${i}`
    dup('question', q.id, where)
    tooLong(`${where}.question`, q.question, caps.question)
    q.options.forEach((o, j) => tooLong(`${where}.options.${j}`, o, caps.option))
    tooLong(`${where}.why`, q.why, caps.why)
    if (!landmarkOf.has(q.landmark)) {
      errors.push({
        code: 'LANDMARK_UNKNOWN',
        where,
        message: `${where}: landmark "${q.landmark}" is not in this tour`,
      })
    }
  })
  model.background.forEach((b, i) => {
    tooLong(`background.${i}.topic`, b.topic, caps.backgroundTopic)
    plain(`background.${i}.topic`, b.topic)
    tooLong(`background.${i}.explanation`, b.explanation, caps.backgroundExplanation)
  })
  model.notToured.forEach((n, i) => {
    tooLong(`notToured.${i}.title`, n.title, caps.notToured)
    plain(`notToured.${i}.title`, n.title)
    n.paths.forEach((p, j) => {
      if (!byPath.has(p))
        errors.push({
          code: 'PATH_UNKNOWN',
          where: `notToured.${i}.paths.${j}`,
          message: `notToured.${i}.paths.${j}: ${p} is not in the diff`,
        })
    })
  })

  return { ok: errors.length === 0, errors, output: errors.length === 0 ? model : null }
}
