import React, { useRef } from 'react';
import { StyleSheet, View, type ViewInstance } from 'react-native';
import { useTranslation } from 'react-i18next';
import { FfiSourceKind, FitSource } from 'veloqrs';

import { useTheme } from '@/shared/app';
import { goBack } from '@/shared/app/navigation';
import { useSheetRequest } from '@/shared/app/sheetRequest';
import { SOURCE_NAME_KEY } from '@/shared/format/syncErrorReason';
import { SheetHeader } from '@/shared/ui';
import { Txt } from '@/shared/ui/Txt';
import { ChromeIcon } from '@/shared/ui/ChromeIcon';
import { Row } from '@/shared/ui/Row';
import { RowGroup } from '@/shared/ui/RowGroup';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { useGpxExport } from '@/features/settings';
import { activityExportAvailability } from '@/features/activity';
import { colors, darkColors, iconSize, spacing } from '@/theme';

/**
 * Whether a kept FIT original names the account that served it. A file the athlete imported or
 * this phone recorded is the original file itself, with no account to credit.
 */
const KEPT_FROM_ACCOUNT = {
  [FfiSourceKind.Intervals]: true,
  [FfiSourceKind.Garmin]: true,
  [FfiSourceKind.Files]: false,
  [FfiSourceKind.Phone]: false,
  [FfiSourceKind.HealthConnect]: false,
  [FfiSourceKind.AppleHealth]: false,
} as const satisfies Record<FfiSourceKind, boolean>;

/**
 * The export sheet of a route, a section or an activity: one row per file format, each sharing the
 * file the engine builds. Only the row chosen shows progress, the others wait. A GPX or FIT row
 * that cannot be written is off, and says why. JSON and CSV rows are there only for an activity
 * with strength sets.
 */
function ExportSheetContent() {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const { input } = useSheetRequest<'sheets/export'>();
  const {
    exportRouteGpx,
    exportRouteFit,
    exportSectionGpx,
    exportSectionFit,
    exportGpx: exportActivityGpx,
    exportFit: exportActivityFit,
    exportStrength,
    exportingKind,
  } = useGpxExport();
  const gpxAnchor = useRef<ViewInstance>(null);
  const fitAnchor = useRef<ViewInstance>(null);
  const jsonAnchor = useRef<ViewInstance>(null);
  const csvAnchor = useRef<ViewInstance>(null);
  const exporting = exportingKind !== null;
  const iconColour = isDark ? darkColors.textSecondary : colors.textSecondary;

  if (!input) return null;
  const { subject, id } = input;
  const sport = input.subject === 'activity' ? undefined : input.sport;
  const availability =
    input.subject === 'activity'
      ? activityExportAvailability(input)
      : {
          gpx: { available: true } as const,
          fit: { available: true } as const,
          json: false,
          csv: false,
        };
  const keptFrom = input.subject === 'activity' ? input.fitKeptFrom : undefined;
  const fitNote =
    input.subject !== 'activity' || input.fitSource == null
      ? undefined
      : input.fitSource !== FitSource.Kept
        ? t('export.fitSourceRebuilt')
        : keptFrom != null && KEPT_FROM_ACCOUNT[keptFrom]
          ? t('export.fitSourceKept', { source: t(SOURCE_NAME_KEY[keptFrom]) })
          : t('export.fitSourceOriginal');
  const strengthRows = [
    { kind: 'json', offered: availability.json, anchor: jsonAnchor, label: t('export.json') },
    { kind: 'csv', offered: availability.csv, anchor: csvAnchor, label: t('export.csv') },
  ] as const;
  const exportGpx =
    subject === 'activity'
      ? (target: string, options: { anchor: React.RefObject<ViewInstance | null> }) =>
          exportActivityGpx({ id: target, anchor: options.anchor })
      : subject === 'route'
        ? exportRouteGpx
        : exportSectionGpx;
  const exportFit =
    subject === 'activity'
      ? (target: string, options: { anchor: React.RefObject<ViewInstance | null> }) =>
          exportActivityFit({ id: target, anchor: options.anchor })
      : subject === 'route'
        ? exportRouteFit
        : exportSectionFit;

  return (
    <View testID="export-sheet" style={styles.sheet}>
      <SheetHeader title={t('export.title')} onClose={() => goBack()} closeTestID="export-close" />
      <RowGroup>
        <Row
          ref={gpxAnchor}
          testID="export-sheet-gpx"
          behaviour="act"
          accessibilityLabel={t('export.gpx')}
          busy={exportingKind === 'gpx'}
          disabled={exporting || !availability.gpx.available}
          onPress={() => exportGpx(id, { sport, anchor: gpxAnchor })}
        >
          <ChromeIcon name="share" size={iconSize.lg} color={iconColour} />
          <FormatLabel
            label={exportingKind === 'gpx' ? t('export.exporting') : t('export.gpx')}
            reason={availability.gpx.available ? undefined : t(availability.gpx.reason)}
          />
        </Row>
        <Row
          ref={fitAnchor}
          testID="export-sheet-fit"
          behaviour="act"
          accessibilityLabel={t('export.fit')}
          busy={exportingKind === 'fit'}
          disabled={exporting || !availability.fit.available}
          onPress={() => exportFit(id, { sport, anchor: fitAnchor })}
        >
          <ChromeIcon name="share" size={iconSize.lg} color={iconColour} />
          <FormatLabel
            label={exportingKind === 'fit' ? t('export.exporting') : t('export.fit')}
            reason={availability.fit.available ? undefined : t(availability.fit.reason)}
            note={fitNote}
          />
        </Row>
        {strengthRows.map(({ kind, offered, anchor, label }) =>
          offered ? (
            <Row
              key={kind}
              ref={anchor}
              testID={`export-sheet-${kind}`}
              behaviour="act"
              accessibilityLabel={label}
              busy={exportingKind === kind}
              disabled={exporting}
              onPress={() => exportStrength(kind, { id, anchor })}
            >
              <ChromeIcon name="share" size={iconSize.lg} color={iconColour} />
              <FormatLabel
                label={exportingKind === kind ? t('export.exporting') : label}
                reason={undefined}
              />
            </Row>
          ) : null
        )}
      </RowGroup>
    </View>
  );
}

/** A format's name, and under it the reason it is off, or what the file is when it is on. */
function FormatLabel({
  label,
  reason,
  note,
}: {
  label: string;
  reason: string | undefined;
  note?: string | undefined;
}) {
  const detail = reason ?? note;
  return (
    <View style={styles.labelColumn}>
      <Txt>{label}</Txt>
      {detail ? (
        <Txt role="caption" tone="secondary">
          {detail}
        </Txt>
      ) : null}
    </View>
  );
}

export default withScreenBoundary(ExportSheetContent, 'Export');

const styles = StyleSheet.create({
  sheet: { paddingBottom: spacing.lg },
  labelColumn: { flex: 1 },
});
