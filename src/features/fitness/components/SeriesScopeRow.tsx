import React from 'react';
import { useTranslation } from 'react-i18next';

import type { SeriesReach, SeriesScope } from '@/features/fitness/lib/weekPlanSheet';
import { Stack, ToggleButtonRow, Txt } from '@/shared/ui';

interface SeriesScopeRowProps {
  scope: SeriesScope;
  onChange: (scope: SeriesScope) => void;
  /** Entries "this and later ones" reaches, the entry itself included. */
  reach: SeriesReach;
  testID: string;
}

/** This one or This and later ones, with how many a later choice changes. */
export function SeriesScopeRow({ scope, onChange, reach, testID }: SeriesScopeRowProps) {
  const { t } = useTranslation();
  return (
    <Stack gap="sm">
      <ToggleButtonRow
        layout="hug"
        testID={testID}
        value={scope}
        onValueChange={(value) => onChange(value === 'later' ? 'later' : 'one')}
        options={[
          { value: 'one', label: t('weekPlan.scopeOne'), testID: `${testID}-one` },
          { value: 'later', label: t('weekPlan.scopeLater'), testID: `${testID}-later` },
        ]}
      />
      {/* Held at one line in both states so the choice never moves the sheet. */}
      <Txt role="caption" tone="secondary" numberOfLines={1} testID={`${testID}-count`}>
        {scope === 'later' && reach === 'unknown'
          ? ' '
          : t('weekPlan.scopeCount', { count: scope === 'later' ? reach : 1 })}
      </Txt>
    </Stack>
  );
}
