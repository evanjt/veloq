/**
 * What a module that must not load the Activity components needs: opening a
 * day's activities from another screen's chart, and the feed cards over a
 * date window. `scripts/lint-feature-imports.mjs`
 * counts an import of it as a barrel import.
 */
export { useOpenDayActivities, type DayActivity } from './hooks/useOpenDayActivities';
export { readFeedCards } from './lib/engineActivityRecord';
export { useActivityPreview } from './hooks/useActivityPreview';
export { CARD_HEIGHT, CARD_MARGIN } from './lib/cardLayout';
