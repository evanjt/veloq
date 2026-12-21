/**
 * Scenario: creating a section and editing its bounds are both work done on the map.
 * Expected behaviour: both run through one bar that names the tool with its live length, gives a
 * hint, and offers Cancel and Save as labelled buttons.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';

import { MapToolBar } from '@/features/maps/components/MapToolBar';
import { mapToolTitle } from '@/features/maps/lib/mapToolTitle';

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());
jest.mock('@/shared/app', () => ({
  useMetricSystem: () => true,
  useTheme: () => ({ isDark: false }),
}));

describe('mapToolTitle', () => {
  it('joins the label and the length in metric', () => {
    expect(mapToolTitle('New section', 7600, true)).toBe('New section · 7.6 km');
  });

  it('gives the length in miles in imperial', () => {
    expect(mapToolTitle('New section', 7600, false)).toBe('New section · 4.7 mi');
  });
});

function bar(over: Partial<React.ComponentProps<typeof MapToolBar>> = {}) {
  const props = {
    title: 'New section · 7.6 km',
    hint: 'Tap to select end point',
    onCancel: jest.fn(),
    onDone: jest.fn(),
    ...over,
  };
  return { props, element: <MapToolBar {...props} /> };
}

describe('MapToolBar', () => {
  it('calls onDone from Save and onCancel from Cancel, once each', async () => {
    const { props, element } = bar();
    await render(element);
    await fireEvent.press(screen.getByRole('button', { name: 'common.save' }));
    expect(props.onDone).toHaveBeenCalledTimes(1);
    expect(props.onCancel).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: 'common.cancel' }));
    expect(props.onCancel).toHaveBeenCalledTimes(1);
  });

  it('refuses Save while it is disabled or busy', async () => {
    const disabled = bar({ doneDisabled: true });
    const view = await render(disabled.element);
    await fireEvent.press(screen.getByRole('button', { name: 'common.save' }));
    expect(disabled.props.onDone).not.toHaveBeenCalled();
    await view.unmount();

    const busy = bar({ busy: true });
    await render(busy.element);
    const save = screen.getByTestId('map-tool-save');
    await fireEvent.press(save);
    expect(busy.props.onDone).not.toHaveBeenCalled();
    // A write under way cannot be taken back, so Cancel is held with it.
    expect(screen.getByRole('button', { name: 'common.cancel' })).toBeDisabled();
  });
});
