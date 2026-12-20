/**
 * The list a screen's blocks are arranged in: one row per block, each with a switch that shows or
 * hides it and, where the athlete sets the order, a pair of buttons that move it up or down. The
 * buttons are the accessible path to an order a drag would give, and they are the only one.
 *
 * An anchor block is always drawn, so its switch is off the table: it reads on and is disabled,
 * and the row says why. The list is controlled. It reports the whole arrangement after each
 * change, ids and shown flags in the order drawn, and keeps nothing of its own.
 */

import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { iconSize, spacing } from '@/theme';
import { IconButton } from './IconButton';
import { RowDivider } from './RowGroup';
import { Stack } from './Stack';
import { SwitchRow } from './SwitchRow';

export interface BlockListItem {
  id: string;
  /** What the row is called, already in the athlete's language. */
  label: string;
  shown: boolean;
  /** An anchor is always shown. */
  anchor: boolean;
}

export interface BlockListChoice {
  id: string;
  shown: boolean;
}

interface BlockListEditorProps {
  items: readonly BlockListItem[];
  onChange: (next: BlockListChoice[]) => void;
  /** Prefixes each row's testID: `<testID>-<id>`, with `-up` and `-down` on its buttons. */
  testID?: string | undefined;
  /**
   * Whether the athlete arranges the order. Off, each row is its switch alone: the screen draws
   * its blocks in an order the engine decides, so a move button would change nothing.
   */
  reorder?: boolean | undefined;
  /**
   * Opens the page of one row. A row draws a chevron after its switch when this is given, and
   * the chevron is the only way in: the switch keeps its own press.
   */
  onOpen?: ((id: string) => void) | undefined;
}

function choices(items: readonly BlockListItem[]): BlockListChoice[] {
  return items.map(({ id, shown }) => ({ id, shown }));
}

/** The arrangement with the item at `from` moved to `to`. */
export function moveBlock(
  items: readonly BlockListItem[],
  from: number,
  to: number
): BlockListChoice[] {
  const next = choices(items);
  if (from === to || from < 0 || to < 0 || from >= next.length || to >= next.length) return next;
  const [moved] = next.splice(from, 1);
  if (moved) next.splice(to, 0, moved);
  return next;
}

export function BlockListEditor({
  items,
  onChange,
  testID = 'block-list',
  reorder = true,
  onOpen,
}: BlockListEditorProps) {
  const { t } = useTranslation();
  const last = items.length - 1;

  return (
    <View testID={testID}>
      {items.map((item, index) => (
        <React.Fragment key={item.id}>
          {index > 0 ? <RowDivider inset="edge" /> : null}
          <Stack row gap="xs" style={reorder ? styles.reorderRow : undefined}>
            <View style={styles.toggle}>
              <SwitchRow
                testID={`${testID}-${item.id}`}
                title={item.label}
                description={item.anchor ? t('layout.alwaysShown') : undefined}
                value={item.shown}
                disabled={item.anchor}
                onValueChange={(shown) =>
                  onChange(choices(items).map((c) => (c.id === item.id ? { ...c, shown } : c)))
                }
              />
            </View>
            {onOpen ? (
              <IconButton
                testID={`${testID}-${item.id}-open`}
                variant="ghost"
                compact
                accessibilityLabel={t('layout.openPage', { name: item.label })}
                onPress={() => onOpen(item.id)}
              >
                <IconButton.Glyph name="chevron-right" size={iconSize.md} />
              </IconButton>
            ) : null}
            {reorder ? (
              <>
                <IconButton
                  testID={`${testID}-${item.id}-up`}
                  variant="ghost"
                  compact
                  accessibilityLabel={t('layout.moveUp', { name: item.label })}
                  disabled={index === 0}
                  onPress={() => onChange(moveBlock(items, index, index - 1))}
                >
                  <IconButton.Glyph name="arrow-up" size={iconSize.md} />
                </IconButton>
                <IconButton
                  testID={`${testID}-${item.id}-down`}
                  variant="ghost"
                  compact
                  accessibilityLabel={t('layout.moveDown', { name: item.label })}
                  disabled={index === last}
                  onPress={() => onChange(moveBlock(items, index, index + 1))}
                >
                  <IconButton.Glyph name="arrow-down" size={iconSize.md} />
                </IconButton>
              </>
            ) : null}
          </Stack>
        </React.Fragment>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  toggle: { flex: 1 },
  // The move buttons end the row, so the row carries the keyline its switch row does not.
  reorderRow: { paddingRight: spacing.md },
});
