import React, { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { settings, FfiSportFamily, type FfiSportFamilyChoice } from 'veloqrs';
import { SwitchRow } from '@/shared/ui';
import { sportFamilyIcon, sportFamilyLabel } from '@/shared/activity/sportCategories';
import { useEngineRead } from '@/shared/native/useEngineSubscription';
import { runSettingCommand } from '@/shared/storage/settingsStorage';
import { SubsectionHeader } from './SubsectionHeader';

/**
 * The families an Insights category can switch, as the engine reports them, and the call that
 * stores one change. None unless the library holds two families, or the category carries no sport.
 */
export function useInsightSportChoices(category: string) {
  const [revision, setRevision] = useState(0);
  const read = useEngineRead(['settings'], [revision]);
  const choices = useMemo(() => {
    const held =
      read(() => settings.screenLayout('insights')).find((b) => b.id === category)?.sportFamilies ??
      [];
    return held.length < 2 ? [] : held;
  }, [read, category]);

  const setFamily = useCallback(
    (family: FfiSportFamily, on: boolean) => {
      const off = choices.filter((c) => (c.family === family ? !on : !c.on)).map((c) => c.family);
      if (!runSettingCommand(() => settings.setInsightsSportFamilies(category, off))) return;
      setRevision((n) => n + 1);
    },
    [category, choices]
  );
  return { choices, setFamily };
}

/**
 * The Sports section of an Insights category page: one switch per sport family the library holds,
 * on while the category keeps that family's rows.
 */
export function InsightSportFamilies({
  category,
  choices,
  setFamily,
}: {
  category: string;
  choices: readonly FfiSportFamilyChoice[];
  setFamily: (family: FfiSportFamily, on: boolean) => void;
}) {
  const { t } = useTranslation();
  if (choices.length === 0) return null;
  return (
    <>
      <SubsectionHeader icon="run" label={t('settings.insightCategory.sports')} />
      {choices.map(({ family, on }) => {
        const name = FfiSportFamily[family] ?? 'Other';
        return (
          <SwitchRow
            key={name}
            title={t(sportFamilyLabel(name))}
            icon={sportFamilyIcon(name)}
            value={on}
            onValueChange={(next) => setFamily(family, next)}
            testID={`insight-sport-family-${category}-${name}`}
          />
        );
      })}
    </>
  );
}
