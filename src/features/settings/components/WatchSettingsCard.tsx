/**
 * The three settings Veloq keeps for the watch: sections during runs, a buzz at a finish and a buzz
 * when a rest ends. The engine stores each choice and carries it in the section sync. A setting
 * reads as waiting until the watch confirms the value chosen, and so stays waiting while the watch
 * is away. Every row keeps its one description line, so a confirmation never moves the page.
 */
import React, { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { sections, type FfiWatchSetting } from 'veloqrs';

import { View } from 'react-native';
import { SectionTitle } from '@/shared/ui';
import { SwitchRow } from '@/shared/ui/SwitchRow';
import { debug } from '@/shared/debug/debug';
import { SettingsCard } from './SettingsCard';
import { settingsStyles } from './settingsStyles';
import {
  getWatchSectionSync,
  subscribeWatchSectionSync,
  syncSectionsToWatch,
} from '../lib/garmin/watchSectionSync';

const log = debug.create('WatchSettings');

const KEYS = ['show_sections', 'buzz_finish', 'buzz_rest'] as const;

const ICONS = {
  show_sections: 'map-marker-path',
  buzz_finish: 'vibrate',
  buzz_rest: 'timer-outline',
} as const;

export function WatchSettingsCard() {
  const { t } = useTranslation();
  const sync = useSyncExternalStore(subscribeWatchSectionSync, getWatchSectionSync);
  const [settings, setSettings] = useState<FfiWatchSetting[]>([]);
  // Before any sync names a watch no watch has confirmed anything, so every row reads as waiting.
  const watchId = sync.watchId ?? '';

  const read = useCallback(() => {
    try {
      setSettings(sections.watchSettings(watchId) ?? []);
    } catch (e) {
      log.warn('watch settings read failed:', e);
    }
  }, [watchId]);

  // A sync ending or the watch answering changes what it confirmed.
  useEffect(() => {
    let live = true;
    void Promise.resolve().then(() => {
      if (live) read();
    });
    return () => {
      live = false;
    };
  }, [read, sync.phase, sync.counts]);

  const choose = (key: string, on: boolean) => {
    try {
      sections.setWatchSetting(key, on);
    } catch (e) {
      log.warn('watch setting write failed:', e);
    }
    read();
    // With the watch away this sends nothing and the row stays waiting.
    void syncSectionsToWatch();
  };

  return (
    <View testID="watch-settings">
      <SectionTitle level="group" style={settingsStyles.groupLabel}>
        {t('garminWatch.settings.title')}
      </SectionTitle>
      <SettingsCard>
        {KEYS.map((key) => {
          const row = settings.find((s) => s.key === key);
          if (!row) return null;
          return (
            <SwitchRow
              key={key}
              icon={ICONS[key]}
              title={t(`garminWatch.settings.${key}`)}
              description={t(
                row.confirmed ? 'garminWatch.settings.confirmed' : 'garminWatch.settings.waiting'
              )}
              descriptionTestID={row.confirmed ? undefined : `watch-setting-waiting-${key}`}
              value={row.on}
              onValueChange={(on) => choose(key, on)}
              testID={`watch-setting-${key}`}
            />
          );
        })}
      </SettingsCard>
    </View>
  );
}
