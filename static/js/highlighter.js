// @ts-check
// highlight.js with regular expressions recognized inside the `${}` of a template string.
import hljs from 'hljs'

// highlight.js leaves this rule out because it took the slash of `${a/b}` for the start of one
// (https://github.com/highlightjs/highlight.js/issues/3288). So a quote in `${s.replace(/"/g, '')}`
// opens a string that hides the closing brace, and the rest of the hunk is drawn as a string.
// The lookbehind keeps division out: a slash starts a regular expression only where a value can start.
// A `!` counts only as a prefix operator: in `${a! / b}` it ends a value, and the slash divides.
// Remove this file when a release includes https://github.com/highlightjs/highlight.js/pull/4666.
const REGEXP_IN_TEMPLATE = {
  ...hljs.REGEXP_MODE,
  begin: /(?<=(?:[([{,;:=?&|>]|(?<![\w$)\]])!|\breturn)\s*)\/(?![/*])(?=[^/\n]*\/)/,
}

// highlight.js compiles a grammar the first time it is used, so the rule is added on import.
for (const lang of ['javascript', 'typescript']) {
  const template = hljs.getLanguage(lang)?.contains?.find(mode => mode.begin === '`')
  const expression = template?.contains?.find(mode => mode.className === 'subst')
  const braces = expression?.contains?.find(mode => String(mode.begin) === String(/\{/))
  expression?.contains?.push(REGEXP_IN_TEMPLATE)
  braces?.contains?.push(REGEXP_IN_TEMPLATE)
}

export default hljs
