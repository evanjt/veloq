import { useState, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { settings, strength, type GpxFile, type StrengthFile } from 'veloqrs';
import {
  buildActivityFitFile,
  buildActivityGpxFile,
  buildRouteFitFile,
  buildRouteGpxFile,
  buildSectionFitFile,
  buildSectionGpxFile,
} from '@/shared/native/gpxFile';
import { shareFile, shareFileBytes, type ShareAnchor } from '@/shared/native/shareFile';
import { chooseAction, inform } from '@/shared/ui/dialog';
import { writeSettingsNow } from '@/shared/storage/settingsStorage';

const RADIUS_KEY = '__export_privacy_radius_m';
const HOME_CHOSEN_KEY = '__export_home_chosen';

/** Metres left out at each end when the athlete asks for the start and end to be left out. */
const LEAVE_OUT_RADIUS_M = '250';

/** Whether the athlete has said what an activity or route file shows of its start and end. */
function privacyAnswered(): boolean {
  try {
    return settings.getSetting(RADIUS_KEY) != null;
  } catch {
    // A read that fails is not an unanswered question: the engine refuses the file itself.
    return true;
  }
}

/** An activity shared by id: the engine reads its track and names it. */
interface ExportParams {
  id: string;
  /** The control the export starts from, which the share sheet points at on iPad. */
  anchor?: ShareAnchor | undefined;
}

/** A route or section shared by id: the engine reads its line and names it. */
interface EngineExportParams {
  sport?: string | undefined;
  /** The control the export starts from, which the share sheet points at on iPad. */
  anchor?: ShareAnchor | undefined;
}

/** The message shown when an export cannot be written, by what it writes. */
type FailureKey = 'export.error' | 'export.fitError' | 'export.strengthError';

/** The file format an export in progress writes. */
type ExportKind = 'gpx' | 'fit' | 'json' | 'csv';

export function useGpxExport() {
  const [exportingKind, setExportingKind] = useState<ExportKind | null>(null);
  const exporting = exportingKind !== null;
  const { t } = useTranslation();

  /**
   * Build the engine's file, then send it. An activity or route file asks once,
   * while the athlete has not answered, whether to leave the start and end out,
   * and a dismissal shares nothing. Nothing is sent, and the athlete is
   * told why, when the engine builds nothing. A failure is reported, not thrown.
   */
  const share = useCallback(
    async function shareFile<F extends { filename: string }>(
      kind: ExportKind,
      build: () => F | null,
      send: (file: F) => Promise<void>,
      failure: FailureKey,
      asksPrivacy = false
    ): Promise<void> {
      if (exporting) return;
      if (asksPrivacy && !privacyAnswered()) {
        chooseAction({
          title: t('export.privacyAskTitle'),
          message: t('export.privacyAskMessage'),
          cancelLabel: t('common.cancel'),
          actions: [
            {
              label: t('export.privacyAskWhole'),
              onPress: () => {
                if (writeSettingsNow({ [RADIUS_KEY]: '0' }))
                  void shareFile(kind, build, send, failure);
              },
            },
            {
              label: t('export.privacyAskLeaveOut'),
              onPress: () => {
                if (writeSettingsNow({ [RADIUS_KEY]: LEAVE_OUT_RADIUS_M, [HOME_CHOSEN_KEY]: '1' }))
                  void shareFile(kind, build, send, failure);
              },
            },
          ],
        });
        return;
      }
      setExportingKind(kind);
      try {
        const file = build();
        if (!file) {
          inform({ title: t('export.failedTitle'), message: t('export.gpxTrimmedAway') });
          return;
        }
        await send(file);
      } catch {
        inform({ title: t('export.failedTitle'), message: t(failure) });
      } finally {
        setExportingKind(null);
      }
    },
    [exporting, t]
  );

  const exportGpx = useCallback(
    ({ id, anchor }: ExportParams) =>
      share(
        'gpx',
        () => buildActivityGpxFile(id),
        (file: GpxFile) =>
          shareFile({ content: file.content, name: file.filename, kind: 'gpx', anchor }),
        'export.error',
        true
      ),
    [share]
  );

  const exportFit = useCallback(
    ({ id, anchor }: ExportParams) =>
      share(
        'fit',
        () => buildActivityFitFile(id),
        (file) => shareFileBytes({ bytes: file.content, name: file.filename, kind: 'fit', anchor }),
        'export.fitError',
        true
      ),
    [share]
  );

  const exportStrength = useCallback(
    (kind: 'json' | 'csv', { id, anchor }: ExportParams) =>
      share(
        kind,
        () => {
          const file = kind === 'json' ? strength.sessionJson(id) : strength.sessionCsv(id);
          // The row is offered only with sets, so an empty answer is a failure to write.
          if (!file) throw new Error('No strength sets to write');
          return file;
        },
        (file: StrengthFile) =>
          shareFile({ content: file.content, name: file.filename, kind, anchor }),
        'export.strengthError'
      ),
    [share]
  );

  const exportRouteGpx = useCallback(
    (groupId: string, { sport, anchor }: EngineExportParams) =>
      share(
        'gpx',
        () => buildRouteGpxFile(groupId, sport),
        (file) => shareFile({ content: file.content, name: file.filename, kind: 'gpx', anchor }),
        'export.error',
        true
      ),
    [share]
  );

  const exportSectionGpx = useCallback(
    (sectionId: string, { sport, anchor }: EngineExportParams) =>
      share(
        'gpx',
        () => buildSectionGpxFile(sectionId, sport),
        (file) => shareFile({ content: file.content, name: file.filename, kind: 'gpx', anchor }),
        'export.error'
      ),
    [share]
  );

  const exportRouteFit = useCallback(
    (groupId: string, { sport, anchor }: EngineExportParams) =>
      share(
        'fit',
        () => buildRouteFitFile(groupId, sport),
        (file) => shareFileBytes({ bytes: file.content, name: file.filename, kind: 'fit', anchor }),
        'export.fitError',
        true
      ),
    [share]
  );

  const exportSectionFit = useCallback(
    (sectionId: string, { sport, anchor }: EngineExportParams) =>
      share(
        'fit',
        () => buildSectionFitFile(sectionId, sport),
        (file) => shareFileBytes({ bytes: file.content, name: file.filename, kind: 'fit', anchor }),
        'export.fitError'
      ),
    [share]
  );

  return {
    exportGpx,
    exportFit,
    exportStrength,
    exportRouteGpx,
    exportSectionGpx,
    exportRouteFit,
    exportSectionFit,
    exporting,
    /** The format being written, null while no export runs. */
    exportingKind,
  };
}
