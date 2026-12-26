/**
 * The layers control every map shares: a round button that opens a menu of
 * labelled rows. A row is a toggle with its key under the label, so the row and
 * its key are one tap target, and a screen reader hears the layer's name with
 * the key's text as the hint. An action row (fit all) sits below a divider.
 *
 * The button goes in the map's control column and anchors the menu. The menu is
 * drawn in the popup layer, above any sheet over the map, no taller than the
 * window and scrolling past that; a tap outside it, or back, closes it.
 */

import React, { useState } from 'react';
import { ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import type { MaterialCommunityIcons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { Menu } from 'react-native-paper';

import { RowDivider } from '@/shared/ui/RowGroup';
import { Icon } from '@/shared/ui/Icon';
import { MenuCheck, useOpenAllowed } from '@/shared/ui/ContextMenu';
import { popupMaxHeight } from '@/shared/ui/popupMaxHeight';
import { elevatedGround } from '@/shared/ui/elevatedGround';
import { useWindowInsets } from '@/shared/app/TopSafeAreaContext';
import { PressTarget } from '@/shared/ui/PressTarget';
import { useBackDismiss } from '@/shared/app/useBackDismiss';
import { colors, darkColors, iconSize, layout, spacing, typography } from '@/theme';
import { MapControlButton } from './MapControlButton';
import { Txt } from '@/shared/ui/Txt';
import { SegmentedSwitch } from '@/shared/ui/SegmentedSwitch';
import type { MapStyleType } from './mapStyles';

type IconName = React.ComponentProps<typeof MaterialCommunityIcons>['name'];

/** The three drawn styles, named, with the one on screen marked. */
export interface MapStyleChoiceRow {
  drawn: MapStyleType;
  /** Satellite imagery can be drawn; offline it is shown disabled. */
  satelliteAvailable: boolean;
  onChoose: (style: MapStyleType) => void;
}

const STYLE_SEGMENTS: readonly { value: MapStyleType; labelKey: StyleLabelKey }[] = [
  { value: 'light', labelKey: 'settings.light' },
  { value: 'dark', labelKey: 'settings.dark' },
  { value: 'satellite', labelKey: 'settings.satellite' },
];
type StyleLabelKey = 'settings.light' | 'settings.dark' | 'settings.satellite';

/** The menu's first row: Light, Dark and Satellite side by side, one tap sets the one wanted. */
export function mapStyleRow(testID: string, choice: MapStyleChoiceRow): MapLayerRow {
  return { testID, icon: 'layers-outline', label: '', onPress: () => {}, styleChoice: choice };
}

/** One row of the menu: a toggle when `checked` is given, else an action. */
export interface MapLayerRow {
  testID: string;
  icon: IconName;
  label: string;
  checked?: boolean;
  onPress: () => void;
  /** The key drawn under the label. */
  layerKey?: React.ReactNode;
  /** The row's change is under way, so a screen reader hears it as busy and a press does nothing. */
  busy?: boolean | undefined;
  /** The key's text, read after the label by a screen reader. */
  keyHint?: string | undefined;
  /** Draws the row as the style switch, in place of a glyph and label. */
  styleChoice?: MapStyleChoiceRow | undefined;
}

function StyleSwitchRow({ row }: { row: MapLayerRow & { styleChoice: MapStyleChoiceRow } }) {
  const { t } = useTranslation();
  const { drawn, satelliteAvailable, onChoose } = row.styleChoice;
  return (
    <View style={styles.styleRow}>
      <SegmentedSwitch
        testID={row.testID}
        value={drawn}
        onChange={onChoose}
        options={STYLE_SEGMENTS.map(({ value, labelKey }) => ({
          value,
          label: t(labelKey),
          disabled: value === 'satellite' && !satelliteAvailable,
        }))}
      />
    </View>
  );
}

function MenuRow({ row, isDark }: { row: MapLayerRow; isDark: boolean }) {
  if (row.styleChoice) return <StyleSwitchRow row={{ ...row, styleChoice: row.styleChoice }} />;
  const palette = isDark ? darkColors : colors;
  const { checked } = row;
  const isToggle = checked !== undefined;
  return (
    // press-area: a menu row that holds a glyph, a label and a state
    <PressTarget
      testID={row.testID}
      style={styles.menuRow}
      onPress={row.onPress}
      accessibilityLabel={row.label}
      accessibilityRole={isToggle ? 'checkbox' : 'button'}
      accessibilityState={
        isToggle || row.busy ? { ...(isToggle ? { checked } : {}), busy: !!row.busy } : undefined
      }
      accessibilityHint={row.layerKey ? row.keyHint : undefined}
    >
      <Icon
        name={row.icon}
        size={iconSize.md}
        color={checked ? palette.actionPrimary : palette.textSecondary}
      />
      <View style={styles.menuLabelColumn}>
        <Txt style={[styles.menuLabel, { color: palette.textPrimary }]}>{row.label}</Txt>
        {row.layerKey}
      </View>
      {isToggle ? <MenuCheck checked={checked} color={palette.actionPrimary} /> : null}
    </PressTarget>
  );
}

/** Whether the menu is open, and how it closes: the button, the scrim and system back. */
export function useLayersMenu(available: boolean) {
  const [requested, setRequested] = useState(false);
  const open = requested && available;
  const close = () => setRequested(false);
  useBackDismiss(open, close);
  return { open, close, toggle: () => setRequested((value) => !value) };
}

/** What the layers button opens: the rows, and the ids and colours the popup is drawn with. */
export interface MapLayersMenuContent {
  testID: string;
  rows: readonly MapLayerRow[];
  /** Rows below the divider that act rather than toggle. */
  actions?: readonly MapLayerRow[];
  isDark: boolean;
  onClose: () => void;
}

function LayersMenuList({ menu }: { menu: MapLayersMenuContent }) {
  const window = useWindowDimensions();
  const insets = useWindowInsets();
  const { rows, actions = [], isDark } = menu;
  return (
    <ScrollView
      testID={menu.testID}
      style={{ maxHeight: popupMaxHeight(window.height, insets.top, insets.bottom) }}
    >
      <View style={styles.menuRows}>
        {rows.map((row) => (
          <MenuRow key={row.testID} row={row} isDark={isDark} />
        ))}
        {actions.length > 0 ? (
          <>
            <View style={styles.menuDividerGap}>
              <RowDivider inset="none" />
            </View>
            {actions.map((row) => (
              <MenuRow key={row.testID} row={row} isDark={isDark} />
            ))}
          </>
        ) : null}
      </View>
    </ScrollView>
  );
}

/** The layers button, which anchors its menu when one is given. */
export function MapLayersButton({
  testID,
  open,
  onPress,
  menu,
}: {
  testID: string;
  open: boolean;
  onPress: () => void;
  menu?: MapLayersMenuContent | undefined;
}) {
  const { t } = useTranslation();
  const openAllowed = useOpenAllowed(open);
  const button = (
    <MapControlButton
      testID={testID}
      selected={open}
      onPress={onPress}
      accessibilityLabel={t('maps.layers')}
      accessibilityState={{ expanded: open }}
    >
      <MapControlButton.Glyph name="layers-outline" />
    </MapControlButton>
  );
  if (!menu) return button;
  const drawn = open && openAllowed;
  const surface = menu.isDark ? darkColors.surfaceRaised : colors.surface;
  return (
    <Menu
      visible={drawn}
      onDismiss={menu.onClose}
      anchor={button}
      mode="flat"
      contentStyle={[
        styles.surface,
        elevatedGround('elevated', menu.isDark, surface),
        { width: layout.mapLayersMenuWidth },
      ]}
    >
      <LayersMenuList menu={menu} />
    </Menu>
  );
}

const styles = StyleSheet.create({
  surface: {
    borderRadius: layout.borderRadiusMd,
  },
  menuRows: {
    paddingVertical: spacing.xs,
  },
  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.smPlus,
    minHeight: layout.minTapTarget,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
  },
  styleRow: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
  },
  menuLabelColumn: {
    flex: 1,
    gap: spacing.xxs,
  },
  menuLabel: {
    ...typography.bodySmall,
    flexShrink: 1,
  },
  menuDividerGap: {
    paddingVertical: spacing.xs,
  },
});
