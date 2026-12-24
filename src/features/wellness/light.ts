/**
 * What a module that must not load the wellness components needs: the wellness
 * source the insights ranking and the widget snapshot read, and the signal that
 * the form display choice was written.
 * `scripts/lint-feature-imports.mjs` counts an import of this file as a barrel
 * import and fails it if it ever re-exports with `export *` or reaches
 * `./components` or `./index`.
 */
export { hasWellnessSourceNow, wellnessSourceNow } from './hooks/useHasWellnessSource';
export { formDisplayChanged } from './hooks/useWellness';
export { trendSourceKind, wellnessSourceKind } from './lib/wellnessSourceCopy';
export type { WellnessSourceKind } from './lib/wellnessSourceCopy';
