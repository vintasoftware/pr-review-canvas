// The shared canvas format: a zip holding manifest.json and review.json at the root, and
// coverage.json when the canvas has coverage. Everything that reads a zip goes through readCanvasZip, so a file from a teammate, from a
// pull request attachment, and from the CLI is checked the same way.
import { unzipSync, zipSync } from 'fflate'
import { type CanvasManifest, CanvasManifestSchema } from '../contract/canvas-manifest.js'
import { type CanvasCoverage, CanvasCoverageSchema, COVERAGE_MAX_BYTES } from '../contract/coverage.js'
import { type ReviewArtifact, ReviewArtifactSchema } from '../contract/review-artifact.js'
import { buildCanvasZipName } from './name.js'

export const MANIFEST_ENTRY = 'manifest.json'
export const REVIEW_ENTRY = 'review.json'
/** Optional: a reader that does not know it leaves it out, and imports the canvas without it. */
export const COVERAGE_ENTRY = 'coverage.json'
export const CANVAS_ZIP_MAX_BYTES = 20 * 1024 * 1024
/** `PK\x03\x04`, the first bytes of every zip. */
export const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04] as const

export interface CanvasZipContents {
  manifest: CanvasManifest
  artifact: ReviewArtifact
  /**
   * The pull request the canvas was made for, once for every reader: the two entries are proved to
   * agree below, and the two ways of holding "no pull request" are settled into one. A canvas
   * generated before the pull request existed names none, and joins the PR that imports it.
   */
  prNumber?: number
  /** The canvas's coverage, when the zip carries a valid one. */
  coverage?: CanvasCoverage
  /** Why the zip's coverage.json was left out. It never quotes the entry. */
  coverageWarning?: string
}

/** A zip that cannot be read as a canvas. `issues` names the problems, never the file's content. */
export class CanvasZipError extends Error {
  readonly code: 'CANVAS_INVALID' | 'CANVAS_TOO_LARGE'
  readonly issues: string[]

  constructor(code: 'CANVAS_INVALID' | 'CANVAS_TOO_LARGE', message: string, issues: string[] = []) {
    super(message)
    this.name = 'CanvasZipError'
    this.code = code
    this.issues = issues
  }
}

export function hasZipMagic(bytes: Uint8Array): boolean {
  return ZIP_MAGIC.every((byte, i) => bytes[i] === byte)
}

/** A canvas as a named zip, ready to export or to share. */
export interface CanvasZip {
  name: string
  bytes: Uint8Array<ArrayBuffer>
  headSha: string
  prNumber?: number
}

/**
 * The zip of a canvas and its manifest, named for it. `prNumber` stamps a canvas made before the
 * pull request existed, so the file name and the manifest name the PR. `coverage`, when given,
 * goes in as coverage.json.
 */
export function zipCanvas(
  stored: CanvasManifest,
  artifact: ReviewArtifact,
  prNumber?: number,
  coverage?: CanvasCoverage | null
): CanvasZip {
  const number = prNumber ?? stored.prNumber
  // The canvas's own time, which its schema checked, names the zip; the manifest carries a copy.
  const timed = { ...stored, generatedAt: artifact.generatedAt }
  const manifest: CanvasManifest = number === undefined ? timed : { ...timed, prNumber: number }
  const zip: CanvasZip = {
    name: buildCanvasZipName({
      repo: manifest.repo,
      headSha: manifest.headSha,
      prNumber: number,
      generatedAt: artifact.generatedAt,
    }),
    bytes: buildCanvasZip(manifest, artifact, coverage),
    headSha: manifest.headSha,
  }
  if (number !== undefined) {
    zip.prNumber = number
  }
  return zip
}

export function buildCanvasZip(
  manifest: CanvasManifest,
  artifact: ReviewArtifact,
  coverage?: CanvasCoverage | null
): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder()
  const entries: Record<string, Uint8Array> = {
    [MANIFEST_ENTRY]: encoder.encode(`${JSON.stringify(manifest, null, 2)}\n`),
    [REVIEW_ENTRY]: encoder.encode(`${JSON.stringify(artifact, null, 2)}\n`),
  }
  if (coverage !== undefined && coverage !== null) {
    // Compact, as the store writes it, and last, so the two entries a canvas needs come first.
    entries[COVERAGE_ENTRY] = encoder.encode(JSON.stringify(coverage))
  }
  // Copied into a plain buffer, so the bytes can be handed straight to a Blob or a Response.
  return Uint8Array.from(zipSync(entries, { level: 6, mtime: new Date(manifest.generatedAt) }))
}

const COVERAGE_LEFT_OUT = `${COVERAGE_ENTRY} was left out because it is not valid coverage`

/** The zip's coverage, or why it was left out. A canvas imports either way. */
function readCoverageEntry(
  entry: Uint8Array | undefined,
  tooLarge: boolean
): Pick<CanvasZipContents, 'coverage' | 'coverageWarning'> {
  if (tooLarge) {
    return {
      coverageWarning: `${COVERAGE_ENTRY} was left out because it is over ${COVERAGE_MAX_BYTES} bytes`,
    }
  }
  if (entry === undefined) {
    return {}
  }
  let raw: unknown
  try {
    raw = JSON.parse(new TextDecoder().decode(entry)) as unknown
  } catch {
    return { coverageWarning: COVERAGE_LEFT_OUT }
  }
  const parsed = CanvasCoverageSchema.safeParse(raw)
  return parsed.success ? { coverage: parsed.data } : { coverageWarning: COVERAGE_LEFT_OUT }
}

function decode(entry: Uint8Array | undefined, name: string, issues: string[]): unknown {
  if (entry === undefined) {
    issues.push(`${name} is missing from the zip`)
    return null
  }
  try {
    return JSON.parse(new TextDecoder().decode(entry)) as unknown
  } catch {
    issues.push(`${name} is not valid JSON`)
    return null
  }
}

/**
 * The entries of the zip, each schema-checked; an unusable coverage.json is left out with a warning. Names with a directory part are ignored rather
 * than written anywhere, so a zip carrying `../../etc/passwd` reads as a zip missing its entries.
 */
export function readCanvasZip(bytes: Uint8Array): CanvasZipContents {
  if (bytes.length > CANVAS_ZIP_MAX_BYTES) {
    throw new CanvasZipError(
      'CANVAS_TOO_LARGE',
      `the canvas zip is larger than ${CANVAS_ZIP_MAX_BYTES} bytes`
    )
  }
  if (!hasZipMagic(bytes)) {
    throw new CanvasZipError('CANVAS_INVALID', 'this file is not a zip', [
      'the file does not start with the zip signature',
    ])
  }
  let entries: Record<string, Uint8Array>
  // Only the first copy of each root entry is inflated, and together they may not claim more than
  // the cap, so a small archive cannot inflate into gigabytes. coverage.json may not claim more
  // than the store would ever write.
  const taken = new Set<string>()
  let claimed = 0
  let coverageTooLarge = false
  try {
    entries = unzipSync(bytes, {
      filter: file => {
        if (file.name !== MANIFEST_ENTRY && file.name !== REVIEW_ENTRY && file.name !== COVERAGE_ENTRY) {
          return false
        }
        if (taken.has(file.name) || claimed + file.originalSize > CANVAS_ZIP_MAX_BYTES) {
          return false
        }
        if (file.name === COVERAGE_ENTRY && file.originalSize > COVERAGE_MAX_BYTES) {
          coverageTooLarge = true
          return false
        }
        taken.add(file.name)
        claimed += file.originalSize
        return true
      },
    })
  } catch (err) {
    throw new CanvasZipError('CANVAS_INVALID', 'the zip could not be read', [
      err instanceof Error ? err.message : String(err),
    ])
  }
  const issues: string[] = []
  const rawManifest = decode(entries[MANIFEST_ENTRY], MANIFEST_ENTRY, issues)
  const rawArtifact = decode(entries[REVIEW_ENTRY], REVIEW_ENTRY, issues)
  if (issues.length > 0) {
    throw new CanvasZipError('CANVAS_INVALID', 'the zip is not a review canvas', issues)
  }
  const manifest = CanvasManifestSchema.safeParse(rawManifest)
  const artifact = ReviewArtifactSchema.safeParse(rawArtifact)
  if (!manifest.success) {
    issues.push(...manifest.error.issues.map(i => `${MANIFEST_ENTRY}: ${i.path.join('.')} ${i.message}`))
  }
  if (!artifact.success) {
    issues.push(...artifact.error.issues.map(i => `${REVIEW_ENTRY}: ${i.path.join('.')} ${i.message}`))
  }
  if (!(manifest.success && artifact.success)) {
    throw new CanvasZipError('CANVAS_INVALID', 'the zip is not a review canvas', issues)
  }
  if (artifact.data.pr.headSha !== manifest.data.headSha) {
    throw new CanvasZipError('CANVAS_INVALID', 'the zip is not a review canvas', [
      `${REVIEW_ENTRY} is for ${artifact.data.pr.headSha.slice(0, 7)} while ${MANIFEST_ENTRY} says ${manifest.data.headSha.slice(0, 7)}`,
    ])
  }
  // A canvas generated before the pull request existed carries no number in review.json, and the
  // export stamps one on the manifest; only two numbers that are both there must agree.
  const artifactPr = artifact.data.pr.number
  const manifestPr = manifest.data.prNumber
  if (artifactPr !== null && manifestPr !== undefined && artifactPr !== manifestPr) {
    throw new CanvasZipError('CANVAS_INVALID', 'the zip is not a review canvas', [
      `${REVIEW_ENTRY} is for #${artifactPr} while ${MANIFEST_ENTRY} says #${manifestPr}`,
    ])
  }
  const contents: CanvasZipContents = {
    manifest: manifest.data,
    artifact: artifact.data,
    ...readCoverageEntry(entries[COVERAGE_ENTRY], coverageTooLarge),
  }
  const prNumber = manifestPr ?? artifactPr
  if (prNumber !== null) {
    contents.prNumber = prNumber
  }
  return contents
}
