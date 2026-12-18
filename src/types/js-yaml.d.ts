declare module 'js-yaml' {
  /**
   * Only the surface the TypeScript scripts use. The package ships no types; a document parses to
   * whatever its YAML holds, so the caller narrows it.
   */
  export function load(text: string): unknown;
}
