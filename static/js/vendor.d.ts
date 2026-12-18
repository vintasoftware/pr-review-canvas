// `prism` is the import-map name of the module the server joins from the prismjs package
// (src/server/prism-module.ts), which ships no types.
declare module 'prism' {
  const Prism: {
    highlight(text: string, grammar: object, language: string): string
    languages: Record<string, object | undefined>
  }
  export default Prism
}
