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
import { colors, darkColors, iconSize, spacing, typography } from '@/theme';

/**
 * The export sheet of a route or a section: one row per file format, each sharing the line the
 * engine holds. Only the row chosen shows progress, the other waits.
 */
function ExportSheetContent() {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const { input } = useSheetRequest<ExportSheetInput, never>();
  const { exportRouteGpx, exportRouteFit, exportSectionGpx, exportSectionFit, exportingKind } =
    useGpxExport();
  const gpxAnchor = useRef<ViewInstance>(null);
  const fitAnchor = useRef<ViewInstance>(null);
  const exporting = exportingKind !== null;
  const iconColour = isDark ? darkColors.textSecondary : colors.textSecondary;

  if (!input) return null;
  const { subject, id, sport } = input;
  const exportGpx = subject === 'route' ? exportRouteGpx : exportSectionGpx;
  const exportFit = subject === 'route' ? exportRouteFit : exportSectionFit;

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
          disabled={exporting}
          onPress={() => exportGpx(id, { sport, anchor: gpxAnchor })}
        >
          <ChromeIcon name="share" size={iconSize.lg} color={iconColour} />
          <Text style={[styles.label, isDark && styles.labelDark]}>
            {exportingKind === 'gpx' ? t('export.exporting') : t('export.gpx')}
          </Text>
        </Row>
        <Row
          ref={fitAnchor}
          testID="export-sheet-fit"
          behaviour="act"
          accessibilityLabel={t('export.fit')}
          busy={exportingKind === 'fit'}
          disabled={exporting}
          onPress={() => exportFit(id, { sport, anchor: fitAnchor })}
        >
          <ChromeIcon name="share" size={iconSize.lg} color={iconColour} />
          <Text style={[styles.label, isDark && styles.labelDark]}>
            {exportingKind === 'fit' ? t('export.exporting') : t('export.fit')}
          </Text>
        </Row>
      </RowGroup>
    </View>
  );
}

export default withScreenBoundary(ExportSheetContent, 'Export');

const styles = StyleSheet.create({
  sheet: { paddingBottom: spacing.lg },
  label: { flex: 1, ...typography.body, color: colors.textPrimary },
  labelDark: { color: darkColors.textPrimary },
});
