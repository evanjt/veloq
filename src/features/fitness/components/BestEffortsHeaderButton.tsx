import React from 'react';
import { useTranslation } from 'react-i18next';
import { GoldTrophy, IconButton } from '@/shared/ui';
import { navigateTo } from '@/shared/app/navigation';
import type { Period } from '@/shared/app/period';
import { bestEffortsHref, bestEffortsPeriodFromDays } from '@/features/stats';
import { iconSize } from '@/theme';

/**
 * The trophy that opens Best Efforts on the given range: the Fitness tab's trailing header item
 * and the Feed's summary card carry it.
 * While a best effort is new, `newDays` is present: the trophy opens on that period instead, draws
 * the gold trophy on its own, and says so, since the shine is not spoken.
 * `compact` draws it in the small button's square with the small glyph, for a card's hero line.
 */
export function BestEffortsHeaderButton({
  period,
  newDays,
  compact = false,
  testID = 'fitness-best-efforts-button',
}: {
  period: Period;
  /** The engine's period for what is new, in days with zero for all time. Absent when nothing is. */
  newDays?: number | undefined;
  compact?: boolean;
  /** Differs per placement, so each screen's button can be found on its own. */
  testID?: string;
}) {
  const { t } = useTranslation();
  const newPeriod = newDays === undefined ? undefined : bestEffortsPeriodFromDays(newDays);
  const isNew = newPeriod !== undefined;
  const target = newPeriod ?? period;
  const glyphSize = compact ? iconSize.sm : iconSize.md;
  return (
    <IconButton
      testID={testID}
      compact={compact}
      accessibilityLabel={t(isNew ? 'bestEffortsScreen.titleNew' : 'bestEffortsScreen.title')}
      onPress={() => navigateTo(bestEffortsHref(target))}
    >
      {isNew ? (
        <GoldTrophy size={glyphSize} testID={testID.replace(/-button$/, '-trophy')} />
      ) : (
        <IconButton.Glyph name="trophy-outline" size={glyphSize} />
      )}
    </IconButton>
  );
}
