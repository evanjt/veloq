/**
 * Scenario: an athlete arranges a screen's blocks in the shared list: a switch shows or hides a
 * block, and a pair of buttons moves it.
 *
 * Expected behaviour: each change reports the whole arrangement in the order drawn, an anchor's
 * switch is off the table, and the first block cannot move up nor the last down.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';

import { BlockListEditor, moveBlock, type BlockListItem } from '@/shared/ui/BlockListEditor';
import { initialiseI18n } from '@/i18n';

jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));
jest.mock('@expo/vector-icons', () => ({ MaterialCommunityIcons: () => null }));

const items: BlockListItem[] = [
  { id: 'chart', label: 'Chart', shown: true, anchor: true },
  { id: 'calendar', label: 'Calendar', shown: true, anchor: false },
  { id: 'history', label: 'History', shown: false, anchor: false },
];

beforeAll(async () => {
  await initialiseI18n();
});

describe('moveBlock', () => {
  it('moves one block and keeps every flag', () => {
    expect(moveBlock(items, 2, 0).map((c) => c.id)).toEqual(['history', 'chart', 'calendar']);
    expect(moveBlock(items, 0, 1)).toEqual([
      { id: 'calendar', shown: true },
      { id: 'chart', shown: true },
      { id: 'history', shown: false },
    ]);
  });

  it('changes nothing for a move off either end or onto itself', () => {
    const same = items.map(({ id, shown }) => ({ id, shown }));
    expect(moveBlock(items, 0, -1)).toEqual(same);
    expect(moveBlock(items, 2, 3)).toEqual(same);
    expect(moveBlock(items, 1, 1)).toEqual(same);
  });
});

describe('BlockListEditor', () => {
  it('reports the arrangement with a block shown when its switch is turned on', async () => {
    const onChange = jest.fn();
    await render(<BlockListEditor items={items} onChange={onChange} />);

    await fireEvent.press(screen.getByTestId('block-list-history'));

    expect(onChange).toHaveBeenCalledWith([
      { id: 'chart', shown: true },
      { id: 'calendar', shown: true },
      { id: 'history', shown: true },
    ]);
  });

  it('reports the arrangement with a block moved down', async () => {
    const onChange = jest.fn();
    await render(<BlockListEditor items={items} onChange={onChange} />);

    await fireEvent.press(screen.getByTestId('block-list-chart-down'));

    expect(onChange).toHaveBeenCalledWith([
      { id: 'calendar', shown: true },
      { id: 'chart', shown: true },
      { id: 'history', shown: false },
    ]);
  });

  it('draws the switches alone when the screen does not take an order', async () => {
    await render(<BlockListEditor items={items} onChange={jest.fn()} reorder={false} />);

    expect(screen.getByTestId('block-list-calendar')).toBeTruthy();
    expect(screen.queryByTestId('block-list-calendar-up')).toBeNull();
    expect(screen.queryByTestId('block-list-calendar-down')).toBeNull();
  });

  it('disables the anchor switch, the first row up and the last row down', async () => {
    const onChange = jest.fn();
    await render(<BlockListEditor items={items} onChange={onChange} />);

    expect(screen.getByTestId('block-list-chart').props.accessibilityState).toMatchObject({
      checked: true,
      disabled: true,
    });
    expect(screen.getByTestId('block-list-chart-up').props.accessibilityState).toMatchObject({
      disabled: true,
    });
    expect(screen.getByTestId('block-list-history-down').props.accessibilityState).toMatchObject({
      disabled: true,
    });
    await fireEvent.press(screen.getByTestId('block-list-chart'));
    expect(onChange).not.toHaveBeenCalled();
  });
});
