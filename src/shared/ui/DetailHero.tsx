/**
 * The name and stat rows drawn over a detail map, or on a sheet's surface. The map sheet's cards
 * and their Peek lay these out, so the rows and the text styles they share live here.
 */

import React from 'react';
import { View, StyleSheet, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { Text } from 'react-native-paper';
import type { MaterialCommunityIcons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';

import {
  colors,
  colorWithOpacity,
  darkColors,
  iconSize,
  layout,
  mapTextShadow,
  opacity,
  spacing,
  typography,
} from '@/theme';
import { FitText } from './FitText';
import { Icon } from './Icon';
import { SportIcon } from '@/shared/activity/SportIcon';
import { HeadingControl } from './HeadingControl';
import { NameText } from './NameText';
import { Shimmer, SkeletonLine } from './Shimmer';
import { Stack } from './Stack';
import { textStyle } from './Txt';
import { useTheme } from '@/shared/app/useTheme';

type MaterialIconName = React.ComponentProps<typeof MaterialCommunityIcons>['name'];

const heroTextStyles = StyleSheet.create({
  name: {
    ...typography.statsValue,
    color: colors.textOnFill,
    textShadowColor: opacity.overlay.full,
    ...mapTextShadow,
  },
  stat: {
    ...typography.bodyCompactBold,
    color: colors.textOnFill,
    textShadowColor: opacity.overlay.full,
    ...mapTextShadow,
  },
  statDivider: {
    ...typography.bodyCompact,
    color: colorWithOpacity(colors.textOnFill, opacity.disabled),
    marginHorizontal: spacing.xsPlus,
    textShadowColor: opacity.overlay.full,
    ...mapTextShadow,
  },
});

function surfaceText(isDark: boolean) {
  const palette = isDark ? darkColors : colors;
  const { statDivider } = StyleSheet.create({
    statDivider: {
      ...typography.bodyCompact,
      color: palette.textSecondary,
      marginHorizontal: spacing.xsPlus,
    },
  });
  return {
    name: textStyle('statsValue', 'primary', isDark),
    stat: textStyle('bodyCompactBold', 'primary', isDark),
    statDivider,
  };
}

const surfaceTextStyles = surfaceText(false);
const surfaceTextStylesDark = surfaceText(true);

/**
 * The Peek block a map sheet shows at its lowest stop: the name row, the date line and the
 * numbers, at these insets. The activity, route and section cards and the skeleton standing in
 * for them all lay their Peek out through `HeroPeek` and `HeroDateLine`, so nothing moves when
 * the data lands.
 */
const peekStyles = StyleSheet.create({
  peek: {
    paddingHorizontal: spacing.md,
    paddingTop: spacing.xs,
    paddingBottom: spacing.sm,
    gap: spacing.xs,
  },
  dateLine: {
    ...typography.bodyCompact,
  },
});

/** The Peek block's frame: its insets and the gap between its rows. */
export function HeroPeek({ testID, children }: { testID?: string; children: React.ReactNode }) {
  return (
    <View testID={testID} style={peekStyles.peek}>
      {children}
    </View>
  );
}

interface HeroDateLineProps {
  children: React.ReactNode;
  testID?: string;
  /**
   * On, the line shrinks to fit rather than wrap, for a date or a span. Off for a word set
   * beside it on the same row, which keeps its size.
   */
  fit?: boolean;
}

/** The text style of a date on a sheet's surface, on its own line or among the numbers. */
function useDateLineStyle() {
  const { isDark } = useTheme();
  return [peekStyles.dateLine, { color: (isDark ? darkColors : colors).textSecondary }];
}

/** The line under a Peek's name: a date, a span, or a status word beside them, on the surface. */
export function HeroDateLine({ children, testID, fit = true }: HeroDateLineProps) {
  const style = useDateLineStyle();
  return fit ? (
    <FitText testID={testID} style={style}>
      {children}
    </FitText>
  ) : (
    <Text testID={testID} style={style}>
      {children}
    </Text>
  );
}

/** The side of the sport chip before a hero's name. */
const TYPE_ICON_SIZE = 28;

interface HeroNameRowProps {
  name: string;
  nameTestID?: string;
  /** Sport-type icon chip shown before the name. */
  icon?: { sport: string; color: string } | { name: MaterialIconName; color: string };
  /** When provided, the name is a heading whose pencil opens the rename sheet. */
  editable?: {
    testIDPrefix: string;
    onStartEdit: () => void;
  };
  /** A control drawn beside the name. */
  accessory?: React.ReactNode;
  /** Drawn on a sheet's surface in the theme's text, rather than over the map in white. */
  onSurface?: boolean;
}

/** The text styles of a name or stats row: over the map, or on a sheet's surface in the theme. */
function useRowText(onSurface: boolean) {
  const { isDark } = useTheme();
  if (!onSurface) {
    return {
      text: {
        name: heroTextStyles.name,
        stat: heroTextStyles.stat,
        statDivider: heroTextStyles.statDivider,
      },
      pencil: colorWithOpacity(colors.textOnFill, opacity.pressed),
    };
  }
  const palette = isDark ? darkColors : colors;
  return {
    text: isDark ? surfaceTextStylesDark : surfaceTextStyles,
    pencil: palette.textSecondary,
  };
}

export function HeroNameRow({
  name,
  nameTestID,
  icon,
  editable,
  accessory,
  onSurface = false,
}: HeroNameRowProps) {
  const { t } = useTranslation();
  const { text, pencil } = useRowText(onSurface);

  return (
    <Stack row gap="sm">
      {icon ? (
        <View style={[styles.typeIcon, { backgroundColor: icon.color }]}>
          {'sport' in icon ? (
            <SportIcon
              type={icon.sport}
              size={iconSize.sm}
              color={colors.textOnFill}
              ground={icon.color}
            />
          ) : (
            <Icon name={icon.name} size={iconSize.sm} color={colors.textOnFill} />
          )}
        </View>
      ) : null}
      {editable ? (
        // A heading that renames when activated: one role per element, and the name is what the
        // headings rotor needs to land on, so the rename is its hint rather than its role.
        <HeadingControl
          testID={`${editable.testIDPrefix}-rename-button`}
          accessibilityLabel={name}
          accessibilityHint={t('common.rename')}
          onPress={editable.onStartEdit}
          style={styles.nameEditTouchable}
        >
          <NameText testID={nameTestID} style={[text.name, styles.heroName]}>
            {name}
          </NameText>
          <Icon name="pencil" size={iconSize.sm} color={pencil} style={styles.editIcon} />
        </HeadingControl>
      ) : (
        <NameText
          testID={nameTestID}
          accessibilityRole="header"
          style={[text.name, styles.heroName]}
        >
          {name}
        </NameText>
      )}
      {accessory}
    </Stack>
  );
}

/** One stat on a hero: the text drawn, and the words a screen reader says for it. */
export interface HeroStat {
  text: string;
  /** Names the value, "Distance: 12.3 km", so the strip read as one element says what each is. */
  label: string;
  /** A date among the numbers, drawn as the date line on a sheet's surface. */
  isDate?: boolean;
}

interface HeroStatsRowProps {
  /** Stats rendered with dot dividers; null/undefined entries are skipped. */
  stats: (HeroStat | null | undefined)[];
  testID?: string;
  statTestIDs?: (string | undefined)[];
  style?: StyleProp<ViewStyle>;
  /** Drawn on a sheet's surface in the theme's text, rather than over the map in white. */
  onSurface?: boolean;
  /** Appended to each stat's text style, for a card with its own colours and size. */
  statStyle?: StyleProp<TextStyle>;
  /** Appended to each divider's style. */
  dividerStyle?: StyleProp<TextStyle>;
  /** Each stat shrinks to fit rather than wrap, for a row past the dense text cap. */
  fit?: boolean;
  /** The parent is one element and speaks these stats, so the row leaves the tree. */
  spokenByParent?: boolean;
}

/**
 * A hero's stat strip, read as one element whose label names each value. The dividers are drawn
 * for the eye and kept out of the accessibility tree.
 */
export function HeroStatsRow({
  stats,
  testID,
  statTestIDs,
  style,
  onSurface = false,
  statStyle,
  dividerStyle,
  fit = false,
  spokenByParent = false,
}: HeroStatsRowProps) {
  const { text } = useRowText(onSurface);
  const dateStyle = useDateLineStyle();
  const StatText = fit ? FitText : Text;
  const visible = stats
    .map((stat, index) => (stat ? { ...stat, testID: statTestIDs?.[index] } : null))
    .filter((entry) => entry != null);
  if (visible.length === 0) return null;

  return (
    <View
      testID={testID}
      accessible={!spokenByParent}
      accessibilityLabel={
        spokenByParent ? undefined : visible.map((entry) => entry.label).join(', ')
      }
      accessibilityElementsHidden={spokenByParent || undefined}
      importantForAccessibility={spokenByParent ? 'no-hide-descendants' : undefined}
      style={[styles.statsRow, style]}
    >
      {visible.map((entry, index) => (
        <React.Fragment key={index}>
          {index > 0 && (
            <Text
              style={[text.statDivider, dividerStyle]}
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
            >
              ·
            </Text>
          )}
          <StatText testID={entry.testID} style={[entry.isDate ? dateStyle : text.stat, statStyle]}>
            {entry.text}
          </StatText>
        </React.Fragment>
      ))}
    </View>
  );
}

/** A name row still to come: a block where the sport chip goes and a bar the name's size. */
export function HeroNameRowSkeleton({
  testID,
  animated = true,
}: {
  testID?: string;
  animated?: boolean;
}) {
  return (
    <Stack row gap="sm" testID={testID}>
      <Shimmer
        width={TYPE_ICON_SIZE}
        height={TYPE_ICON_SIZE}
        borderRadius={layout.borderRadiusSm}
        animated={animated}
      />
      <SkeletonLine text={typography.statsValue} width="60%" animated={animated} />
    </Stack>
  );
}

/** The date line still to come, the height of the line it becomes. */
export function HeroDateLineSkeleton({
  testID,
  animated = true,
}: {
  testID?: string;
  animated?: boolean;
}) {
  return (
    <View testID={testID}>
      <SkeletonLine text={peekStyles.dateLine} width="45%" animated={animated} />
    </View>
  );
}

/** A stat strip still to come: one bar a number's size for each stat it will hold. */
export function HeroStatsRowSkeleton({
  count,
  testIDPrefix,
  animated = true,
}: {
  count: number;
  testIDPrefix?: string;
  animated?: boolean;
}) {
  return (
    <View style={[styles.statsRow, styles.statsRowSkeleton]}>
      {Array.from({ length: count }, (_, index) => (
        <View key={index} testID={testIDPrefix ? `${testIDPrefix}${index}` : undefined}>
          <SkeletonLine
            text={typography.bodyCompactBold}
            width={STAT_SKELETON_WIDTH}
            animated={animated}
          />
        </View>
      ))}
    </View>
  );
}

/** About the width of one short number on the strip, "12.3 km" or "1:02". */
const STAT_SKELETON_WIDTH = spacing.xxl + spacing.md;

const styles = StyleSheet.create({
  typeIcon: {
    width: TYPE_ICON_SIZE,
    height: TYPE_ICON_SIZE,
    borderRadius: layout.borderRadiusSm,
    justifyContent: 'center',
    alignItems: 'center',
  },
  heroName: {
    flex: 1,
  },
  nameEditTouchable: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  editIcon: {
    marginLeft: spacing.xs,
  },
  statsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: spacing.xsPlus,
    flexWrap: 'wrap',
  },
  statsRowSkeleton: {
    gap: spacing.md,
  },
});
