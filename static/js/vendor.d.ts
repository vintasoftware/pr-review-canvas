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
  const hljs: {
    REGEXP_MODE: Mode
    highlight(code: string, options: HighlightOptions): HighlightResult
    getLanguage(name: string): Mode | undefined
  }
  export default hljs
}
