/**
 * Scenario: a section's edit bounds handles are laid out on a phone-width track, and the start
 * handle is stepped towards the end handle.
 * Expected behaviour: the start stops one handle width short of the end once the track is
 * measured, so the two touch areas never cover each other.
 */
import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';

import { SectionTrimOverlay } from '@/features/routes/components/SectionTrimOverlay';

jest.mock('react-i18next', () => require('../../__shared__/i18nMock').keysOnly());

const TRACK_WIDTH = 330;
const POINT_COUNT = 1000;
const END_INDEX = POINT_COUNT - 1;

function renderOverlay(startIndex: number) {
  const onStartChange = jest.fn();
  const view = render(
    <SectionTrimOverlay
      pointCount={POINT_COUNT}
      startIndex={startIndex}
      endIndex={END_INDEX}
      isSaving={false}
      isExpandMode={false}
      onStartChange={onStartChange}
      onEndChange={jest.fn()}
      onToggleExpand={jest.fn()}
    />
  );
  act(() => {
    view.getByTestId('section-trim-track').props.onLayout({
      nativeEvent: { layout: { width: TRACK_WIDTH } },
    });
  });
  return { view, onStartChange };
}

describe('SectionTrimOverlay start handle gap', () => {
  vaultIt('lets the start step up to one handle width short of the end', () => {
    // 28 dp of a 330 dp track over 999 intervals is 84.8, so the gap rounds up to 85.
    const { view, onStartChange } = renderOverlay(913);
    const later = view.getByLabelText('sections.trimStartLater');
    expect(later.props.accessibilityState.disabled).toBe(false);
    fireEvent.press(later);
    expect(onStartChange).toHaveBeenLastCalledWith(914);
  });

  vaultIt('disables the start step once it sits one handle width short of the end', () => {
    const { view } = renderOverlay(914);
    expect(view.getByLabelText('sections.trimStartLater').props.accessibilityState.disabled).toBe(
      true
    );
  });
});
