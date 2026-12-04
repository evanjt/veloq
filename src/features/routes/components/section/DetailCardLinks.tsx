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
import { LINK_BLOCKS, type LinkBlock } from '../../lib/sectionLayout';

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
  /**
   * The rows to draw and their order, from the athlete's layout. Absent draws every row the
   * subject has, in the default order. A listed row the subject has no handler for is not drawn.
   */
  rows?: readonly LinkBlock[] | undefined;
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
  rows = LINK_BLOCKS,
}: DetailCardLinksProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const iconColour = isDark ? darkColors.textSecondary : colors.textSecondary;
  const labelStyle = [styles.label, isDark && styles.labelDark];
  const history = t('sectionHistory.title');
  const prefix = subject === 'route' ? 'route' : 'section';

  const drawn: Record<LinkBlock, React.ReactNode> = {
    calendar: (
      <Row
        key="calendar"
        testID={`${prefix}-open-calendar`}
        behaviour="navigate"
        accessibilityLabel={t('sections.calendarLink')}
        onPress={onOpenCalendar}
      >
        <Icon name="calendar-month-outline" size={iconSize.lg} color={iconColour} />
        <Text style={labelStyle}>{t('sections.calendarLink')}</Text>
      </Row>
    ),
    laps: onOpenLaps ? (
      <Row
        key="laps"
        testID={`${prefix}-open-laps`}
        behaviour="navigate"
        accessibilityLabel={t('sections.laps')}
        onPress={onOpenLaps}
      >
        <Icon name="repeat" size={iconSize.lg} color={iconColour} />
        <Text style={labelStyle}>{t('sections.laps')}</Text>
      </Row>
    ) : null,
    history: onOpenHistory ? (
      <Row
        key="history"
        testID={`${prefix}-open-history`}
        behaviour="navigate"
        accessibilityLabel={historyCount > 0 ? `${history} · ${historyCount}` : history}
        onPress={onOpenHistory}
      >
        <Icon name="history" size={iconSize.lg} color={iconColour} />
        <Text style={labelStyle}>
          {historyCount > 0 ? `${history} · ${historyCount}` : history}
        </Text>
      </Row>
    ) : null,
    export: onOpenExport ? (
      <Row
        key="export"
        testID={`${prefix}-open-export`}
        behaviour="navigate"
        accessibilityLabel={t('export.title')}
        onPress={onOpenExport}
      >
        <ChromeIcon name="share" size={iconSize.lg} color={iconColour} />
        <Text style={labelStyle}>{t('export.title')}</Text>
      </Row>
    ) : null,
  };
  const present = rows.map((row) => drawn[row]).filter((row) => row !== null);
  if (present.length === 0) return null;

  return <RowGroup>{present}</RowGroup>;
}

const styles = StyleSheet.create({
  label: { flex: 1, ...typography.body, color: colors.textPrimary },
  labelDark: { color: darkColors.textPrimary },
});
