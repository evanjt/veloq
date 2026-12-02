import { useState, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import type { GpxFile } from 'veloqrs';
import {
  buildActivityFitFile,
  buildActivityGpxFile,
  buildRouteFitFile,
  buildRouteGpxFile,
  buildSectionFitFile,
  buildSectionGpxFile,
} from '@/shared/native/gpxFile';
import { shareFile, shareFileBytes, type ShareAnchor } from '@/features/settings/lib/shareFile';
import { inform } from '@/shared/ui/dialog';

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
type FailureKey = 'export.error' | 'export.fitError';

/** The file format an export in progress writes. */
type ExportKind = 'gpx' | 'fit';

export function useGpxExport() {
  const [exportingKind, setExportingKind] = useState<ExportKind | null>(null);
  const exporting = exportingKind !== null;
  const { t } = useTranslation();

  /**
   * Build the engine's file, then send it. Nothing is sent, and the athlete is
   * told why, when the engine builds nothing. A failure is reported, not thrown.
   */
  const share = useCallback(
    async <F extends { filename: string }>(
      kind: ExportKind,
      build: () => F | null,
      send: (file: F) => Promise<void>,
      failure: FailureKey
    ) => {
      if (exporting) return;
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
        'export.error'
      ),
    [share]
  );

  const exportFit = useCallback(
    ({ id, anchor }: ExportParams) =>
      share(
        'fit',
        () => buildActivityFitFile(id),
        (file) => shareFileBytes({ bytes: file.content, name: file.filename, kind: 'fit', anchor }),
        'export.fitError'
      ),
    [share]
  );

  const exportRouteGpx = useCallback(
    (groupId: string, { sport, anchor }: EngineExportParams) =>
      share(
        'gpx',
        () => buildRouteGpxFile(groupId, sport),
        (file) => shareFile({ content: file.content, name: file.filename, kind: 'gpx', anchor }),
        'export.error'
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
        'export.fitError'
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
    exportRouteGpx,
    exportSectionGpx,
    exportRouteFit,
    exportSectionFit,
    exporting,
    /** The format being written, null while no export runs. */
    exportingKind,
  };
}
