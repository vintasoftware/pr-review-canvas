// Changes to Prism. `prismModule` puts this text in the joined module, after the grammars,
// where `Prism` is the core's own name.
/* global Prism */

// Brackets, commas and operators have no color of their own. As plain text they make the markup
// of a diff less than half as large.
const unwrap = tokens =>
  tokens.flatMap(token => {
    if (typeof token === 'string') {
      return token
    }
    if (Array.isArray(token.content)) {
      token.content = unwrap(token.content)
    }
    return (token.type === 'punctuation' || token.type === 'operator') && !token.alias ? token.content : token
  })
Prism.hooks.add('after-tokenize', env => {
  env.tokens = unwrap(env.tokens)
})

// The core's own escape, without its change of a no-break space to a plain space: the page must
// not show a character that the file does not have.
Prism.util.encode = function encode(tokens) {
  if (tokens instanceof Prism.Token) {
    return new Prism.Token(tokens.type, encode(tokens.content), tokens.alias)
  }
  return Array.isArray(tokens) ? tokens.map(encode) : tokens.replace(/&/g, '&amp;').replace(/</g, '&lt;')
}

// A Python docstring that starts a line with a word and has no end in the text runs to the end
// of the text, as Prism's own block comment does. So a chunk that ends inside a docstring it
// opened has its last lines drawn as a string. Quotes with nothing after them stay as they are:
// they can be the end of a docstring that the chunk started inside.
Prism.languages.insertBefore('python', 'string', {
  'docstring-start': {
    pattern: /(^[ \t]*)(?:[rub]|br|rb)?("""|''')(?=[a-z\\])(?:(?!\2)[\s\S])*(?![\s\S])/im,
    lookbehind: true,
    greedy: true,
    alias: 'string',
  },
})
