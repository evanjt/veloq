import React from 'react';
import { useTranslation } from 'react-i18next';
import { useTheme } from '@/shared/app';
import { Row } from '@/shared/ui/Row';
import { RowGroup } from '@/shared/ui/RowGroup';
import { ChromeIcon } from '@/shared/ui/ChromeIcon';
import { Icon } from '@/shared/ui/Icon';
import { Text } from 'react-native-paper';
import { StyleSheet } from 'react-native';
import { colors, darkColors, iconSize, typography } from '@/theme';

interface DetailCardLinksProps {
  /** Whose card the rows sit on, which prefixes each row's testID. */
  subject: 'section' | 'route';
  onOpenCalendar: () => void;
  /** Absent when the subject has no laps page, or no lap was ridden more than once. */
  onOpenLaps?: (() => void) | undefined;
  /** Absent when the subject keeps no history. */
  onOpenHistory?: (() => void) | undefined;
  /** How many entries the history holds, named on its row when above zero. */
  historyCount?: number | undefined;
  /** Absent when there is no line to export. */
  onOpenExport?: (() => void) | undefined;
}

/**
 * The pages and sheets a route's or section's card opens below its chart, as one group of
 * navigation rows: the calendar, the laps, the history and the export.
 */
export function DetailCardLinks({
  subject,
  onOpenCalendar,
  onOpenLaps,
  onOpenHistory,
  historyCount = 0,
  onOpenExport,
}: DetailCardLinksProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const iconColour = isDark ? darkColors.textSecondary : colors.textSecondary;
  const labelStyle = [styles.label, isDark && styles.labelDark];
  const history = t('sectionHistory.title');

  return (
    <RowGroup>
      <Row
        testID={subject === 'route' ? 'route-open-calendar' : 'section-open-calendar'}
        behaviour="navigate"
        accessibilityLabel={t('sections.calendarLink')}
        onPress={onOpenCalendar}
      >
        <Icon name="calendar-month-outline" size={iconSize.lg} color={iconColour} />
        <Text style={labelStyle}>{t('sections.calendarLink')}</Text>
      </Row>
      {onOpenLaps ? (
        <Row
          testID={subject === 'route' ? 'route-open-laps' : 'section-open-laps'}
          behaviour="navigate"
          accessibilityLabel={t('sections.laps')}
          onPress={onOpenLaps}
        >
          <Icon name="repeat" size={iconSize.lg} color={iconColour} />
          <Text style={labelStyle}>{t('sections.laps')}</Text>
        </Row>
      ) : null}
      {onOpenHistory ? (
        <Row
          testID={subject === 'route' ? 'route-open-history' : 'section-open-history'}
          behaviour="navigate"
          accessibilityLabel={historyCount > 0 ? `${history} · ${historyCount}` : history}
          onPress={onOpenHistory}
        >
          <Icon name="history" size={iconSize.lg} color={iconColour} />
          <Text style={labelStyle}>
            {historyCount > 0 ? `${history} · ${historyCount}` : history}
          </Text>
        </Row>
      ) : null}
      {onOpenExport ? (
        <Row
          testID={subject === 'route' ? 'route-open-export' : 'section-open-export'}
          behaviour="navigate"
          accessibilityLabel={t('export.title')}
          onPress={onOpenExport}
        >
          <ChromeIcon name="share" size={iconSize.lg} color={iconColour} />
          <Text style={labelStyle}>{t('export.title')}</Text>
        </Row>
      ) : null}
    </RowGroup>
  );
}

const styles = StyleSheet.create({
  label: { flex: 1, ...typography.body, color: colors.textPrimary },
  labelDark: { color: darkColors.textPrimary },
});
