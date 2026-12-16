// `hljs` is the import-map name of @highlightjs/cdn-assets/es/highlight.min.js, which ships no types.
declare module 'hljs' {
  interface HighlightResult {
    value: string
  }
  interface HighlightOptions {
    language: string
    ignoreIllegals?: boolean
  }
  /** One rule of a grammar. */
  interface Mode {
    className?: string
    begin?: string | RegExp
    contains?: Mode[]
  }
  type LanguageDefinition = (hljs: Highlighter) => Mode
  interface Language extends Mode {
    rawDefinition?: LanguageDefinition
  }
  interface Highlighter {
    REGEXP_MODE: Mode
    highlight(code: string, options: HighlightOptions): HighlightResult
    getLanguage(name: string): Language | undefined
    listLanguages(): string[]
    newInstance(): Highlighter
    registerLanguage(name: string, definition: LanguageDefinition): void
  }
  const hljs: Highlighter
  export default hljs
}
