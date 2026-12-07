// Keyed lines of commit messages (`Key: value`), read by one rule from a clone (git.ts) and from a
// forge's API (the static viewer). This module runs no git, so a browser can import it.

/** The key of the lines that carry the author's settled decisions (src/review/settled-decisions.ts). */
export const SETTLED_DECISION_KEY = 'Settled-decision'

/**
 * Every value of `key` in a commit message, in order. Any line counts, not only git's trailer
 * block, and so does a line indented, as under a list item. The key is one of this tool's own
 * names, letters and dashes, so it needs no escaping.
 */
export function keyedValues(message: string, key: string): string[] {
  const keyed = new RegExp(`^\\s*${key}:(.*)$`, 'i')
  return message
    .split(/\r?\n/)
    .map(line => keyed.exec(line)?.[1]?.trim() ?? '')
    .filter(value => value !== '')
}
