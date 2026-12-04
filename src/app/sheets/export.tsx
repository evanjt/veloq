import React, { useRef } from 'react';
import { StyleSheet, View, type ViewInstance } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';

import { useTheme } from '@/shared/app';
import { goBack } from '@/shared/app/navigation';
import type { ExportSheetInput } from '@/shared/app/exportSheet';
import { useSheetRequest } from '@/shared/app/sheetRequest';
import { SheetHeader } from '@/shared/ui';
import { ChromeIcon } from '@/shared/ui/ChromeIcon';
import { Row } from '@/shared/ui/Row';
import { RowGroup } from '@/shared/ui/RowGroup';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { useGpxExport } from '@/features/settings';
import { activityExportAvailability } from '@/features/activity';
import { colors, darkColors, iconSize, spacing, typography } from '@/theme';

/**
 * The export sheet of a route, a section or an activity: one row per file format, each sharing the
 * file the engine builds. Only the row chosen shows progress, the other waits. An activity's
 * format that cannot be written is off, and its row says why.
 */
function ExportSheetContent() {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const { input } = useSheetRequest<ExportSheetInput, never>();
  const {
    exportRouteGpx,
    exportRouteFit,
    exportSectionGpx,
    exportSectionFit,
    exportGpx: exportActivityGpx,
    exportFit: exportActivityFit,
    exportingKind,
  } = useGpxExport();
  const gpxAnchor = useRef<ViewInstance>(null);
  const fitAnchor = useRef<ViewInstance>(null);
  const exporting = exportingKind !== null;
  const iconColour = isDark ? darkColors.textSecondary : colors.textSecondary;

  if (!input) return null;
  const { subject, id } = input;
  const sport = input.subject === 'activity' ? undefined : input.sport;
  const availability =
    input.subject === 'activity'
      ? activityExportAvailability(input)
      : { gpx: { available: true } as const, fit: { available: true } as const };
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
            isDark={isDark}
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
            isDark={isDark}
          />
        </Row>
      </RowGroup>
    </View>
  );
}

/** A format's name, and under it the reason it is off when it is. */
function FormatLabel({
  label,
  reason,
  isDark,
}: {
  label: string;
  reason: string | undefined;
  isDark: boolean;
}) {
  return (
    <View style={styles.labelColumn}>
      <Text style={[styles.label, isDark && styles.labelDark]}>{label}</Text>
      {reason ? <Text style={[styles.reason, isDark && styles.reasonDark]}>{reason}</Text> : null}
    </View>
  );
}

export default withScreenBoundary(ExportSheetContent, 'Export');

const styles = StyleSheet.create({
  sheet: { paddingBottom: spacing.lg },
  labelColumn: { flex: 1 },
  label: { ...typography.body, color: colors.textPrimary },
  labelDark: { color: darkColors.textPrimary },
  reason: { ...typography.caption, color: colors.textSecondary },
  reasonDark: { color: darkColors.textSecondary },
});
