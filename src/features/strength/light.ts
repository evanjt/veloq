/**
 * What the widget snapshot, which runs headless, and the activity detail read
 * take from strength without loading its components.
 * `scripts/lint-feature-imports.mjs` counts an import of this file as a barrel
 * import and fails it if it ever re-exports with `export *` or reaches
 * `./components` or `./index`.
 */
export { MUSCLE_NAME_KEYS } from './lib/muscleNames';
export { muscleName } from './lib/muscleNames';
export {
  buildStrengthBalancePairs,
  normaliseStrengthProgression,
  normaliseStrengthSummary,
} from './lib/analysis';
export { balanceStatusLabelKey, formatBalanceRatio, formatSetCount } from './lib/formatting';
export { BODY_BOX } from './lib/bodyScale';
export { STRENGTH_HERO_SCALE, strengthHeroLayout } from './lib/strengthHeroLayout';
export type { StrengthBalancePair, StrengthProgressionRecord, StrengthSummary } from './types';
