// No imports: the static viewer reads this too, and must not reach the generation context's
// project config, which needs Node.
export const LARGE_PR = { files: 400, lines: 50_000 } as const

/**
 * A change set big enough that the prompt stops inlining diffs, the model keeps to 6 annotations
 * per file, and the page says so in its header.
 */
export function isLargePr(counts: { files: number; additions: number; deletions: number }): boolean {
  return counts.files > LARGE_PR.files || counts.additions + counts.deletions > LARGE_PR.lines
}
