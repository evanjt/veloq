/**
 * The one-time notice that the activity library was rebuilt.
 *
 * A database that cannot be opened or migrated is renamed aside and a fresh one
 * takes its place. The athlete then opens the app to an empty feed, an empty
 * routes tab and a sync starting from nothing, which is indistinguishable from
 * a first install for however long the resync takes. Their sections, the
 * ledger, the pins and the suppressions all came across, and until this card
 * nothing said so. When nothing could be carried across, the card still says
 * the library was rebuilt, without a kept list. Rides read from a file that
 * could not be kept are named on a line of their own, with the way back:
 * importing their files again. Export and backup choices kept with the rest
 * are named in the kept list; when their settings table could not be read, a
 * line says which settings to check.
 *
 * An engine open captures the one-shot report, including an open after this
 * notice mounted on the login screen. The notice is the platform alert, raised
 * once when the report appears; its button and an Android dismiss both clear
 * the report. It is a launch modal, so it waits for `launchSurfaces` to give it
 * the slot: a first load's tour keeps it, and it takes it from What's New.
 */
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import { useEngineStatus } from '@/shared/native/engineStatus';

import {
  quarantineNoticeParts,
  quarantineRidesLost,
  quarantineSettingsUnread,
  type QuarantineNoticeKey,
} from '../lib/backup/quarantineNotice';
import { clearQuarantineReport } from '../lib/backup/quarantineReport';
import { useLaunchSurfaces } from '../hooks/useLaunchSurfaces';
import { useWhatsNewStore } from '../stores/WhatsNewStore';
import { inform } from '@/shared/ui/dialog';

/**
 * Spelled out rather than built from the key, so the unused-key guard can see
 * every one of them. A template prefix would need an exemption, and the
 * exemption is what stops the guard noticing when one of these is dropped.
 */
const KEPT_KEY = {
  ridesCarried: 'engine.quarantine.kept.ridesCarried',
  recordings: 'engine.quarantine.kept.recordings',
  routeNames: 'engine.quarantine.kept.routeNames',
  sections: 'engine.quarantine.kept.sections',
  history: 'engine.quarantine.kept.history',
  geometry: 'engine.quarantine.kept.geometry',
  pins: 'engine.quarantine.kept.pins',
  intents: 'engine.quarantine.kept.intents',
  settings: 'engine.quarantine.kept.settings',
} as const satisfies Record<QuarantineNoticeKey, string>;

export function LibraryRebuiltNotice() {
  const { t } = useTranslation();
  const report = useEngineStatus((s) => s.quarantineReport);
  const ownsSlot = useLaunchSurfaces().modal === 'libraryRebuilt';
  const takeLaunchSlot = useWhatsNewStore((s) => s.takeLaunchSlot);

  const announced = useRef<typeof report>(null);

  useEffect(() => {
    const parts = quarantineNoticeParts(report);
    // A language change re-creates `t`; the same report is not announced twice.
    if (!parts || !ownsSlot || announced.current === report) return;
    announced.current = report;
    takeLaunchSlot('libraryRebuilt');

    const kept = parts
      .map((part) => t(KEPT_KEY[part.key], { count: part.count }))
      .join(t('engine.quarantine.separator'));
    const keptLine =
      parts.length > 0
        ? t('engine.quarantine.kept.lead', { kept })
        : t('engine.quarantine.keptNothing');

    const ridesLost = quarantineRidesLost(report);
    const lines = [
      keptLine,
      ...(ridesLost > 0
        ? [t('engine.quarantine.ridesLost', { count: ridesLost }), t('engine.quarantine.ridesLostBackup')]
        : []),
      ...(quarantineSettingsUnread(report) ? [t('engine.quarantine.settingsUnread')] : []),
      t('engine.quarantine.resyncing'),
    ];

    inform({
      title: t('engine.quarantine.title'),
      message: lines.join('\n'),
      dismissLabel: t('engine.quarantine.dismiss'),
      onDismiss: clearQuarantineReport,
    });
  }, [report, ownsSlot, takeLaunchSlot, t]);

  return null;
}
