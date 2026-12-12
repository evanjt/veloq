import React from 'react';
import { fireEvent, render, act } from '@testing-library/react-native';
import {
  SectionTrimOverlay,
  SectionTrimToolBar,
} from '@/features/routes/components/SectionTrimOverlay';
import type { ReactTestInstance } from 'react-test-renderer';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { colors, opacity } from '@/theme';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => ({
      ...jest.requireActual('react-i18next'),
      useTranslation: () => ({
        t: (key: string) => key,
      }),
    }),
    () => require('@/__tests__/__shared__/i18nMock').keysOnly(),
  ])
);

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app', [
    () => ({
      ...jest.requireActual('@/shared/app'),
      useMetricSystem: () => true,
    }),
    () => jest.requireActual('@/shared/app'),
  ])
);

jest.mock('react-native-gesture-handler', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-native-gesture-handler', [
    () => {
      const actual = jest.requireActual('react-native-gesture-handler');
      const chain = (): unknown => new Proxy(() => undefined, { get: () => chain, apply: chain });
      return {
        ...actual,
        Gesture: { Pan: chain },
        GestureDetector: ({ children }: { children: React.ReactNode }) => children,
      };
    },
    () => ({
      ...jest.requireActual('react-native-gesture-handler'),
      GestureHandlerRootView: require('react-native').View,
    }),
  ])
);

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
      onStartChange={onStartChange}
      onEndChange={jest.fn()}
    />
  );
  act(() => {
    view.getByTestId('section-trim-track').props.onLayout({
      nativeEvent: { layout: { width: TRACK_WIDTH } },
    });
  });
  return { view, onStartChange };
}

afterAll(settleVariants);

describe('sectionStatusLineControls', () => {
  beforeAll(() => {
    useVariant('react-i18next', 0);
    useVariant('@/shared/app', 0);
    useVariant('react-native-gesture-handler', 0);
  });

  describe('section trim reset control', () => {
    const props = {
      pointCount: 100,
      startIndex: 10,
      endIndex: 60,
      trimmedDistance: 500,
      isSaving: false,
      canReset: true,
      onConfirm: jest.fn(),
      onCancel: jest.fn(),
      onReset: jest.fn(),
    };

    vaultIt('finds reset in the tool bar by role and name and fires it', async () => {
      const onReset = jest.fn();
      const { getByRole } = await render(<SectionTrimToolBar {...props} onReset={onReset} />);
      await fireEvent.press(getByRole('button', { name: 'common.reset' }));
      expect(onReset).toHaveBeenCalledTimes(1);
    });

    vaultIt('hides reset when there is nothing to reset', async () => {
      const { queryByRole } = await render(<SectionTrimToolBar {...props} canReset={false} />);
      expect(queryByRole('button', { name: 'common.reset' })).toBeNull();
    });

    it('disables reset while an edit is pending', async () => {
      const onReset = jest.fn();
      const { getByRole } = await render(
        <SectionTrimToolBar {...props} isSaving onReset={onReset} />
      );
      const reset = getByRole('button', { name: 'common.reset' });

      expect(reset).toBeDisabled();
      await fireEvent.press(reset);
      expect(onReset).not.toHaveBeenCalled();
    });
  });

  /**
   * Scenario: editing a section's bounds is work done on the map, like creating one.
   * Expected behaviour: the edit runs in the shared map tool bar, headed with the kept length, and
   * the panel under the map keeps only the handles, the steps.
   */

  describe('section trim in the map tool bar', () => {
    const panelProps = {
      pointCount: 100,
      startIndex: 10,
      endIndex: 60,
      onStartChange: jest.fn(),
      onEndChange: jest.fn(),
    };

    vaultIt('heads the bar with the tool and the kept length, and saves from Save', async () => {
      const onConfirm = jest.fn();
      const onCancel = jest.fn();
      const { getByTestId, getByText, getByRole } = await render(
        <SectionTrimToolBar
          pointCount={100}
          startIndex={10}
          endIndex={60}
          trimmedDistance={7600}
          isSaving={false}
          canReset={false}
          onConfirm={onConfirm}
          onCancel={onCancel}
          onReset={jest.fn()}
        />
      );
      expect(getByTestId('map-tool-bar')).toBeTruthy();
      expect(getByText('sections.editBounds · 7.6 km')).toBeTruthy();
      expect(getByText('sections.trimPrecisionHint')).toBeTruthy();
      await fireEvent.press(getByRole('button', { name: 'common.save' }));
      expect(onConfirm).toHaveBeenCalledTimes(1);
      await fireEvent.press(getByTestId('section-trim-cancel'));
      expect(onCancel).toHaveBeenCalledTimes(1);
    });

    vaultIt('leaves the panel without its own length, Cancel, Save or Reset', async () => {
      const { getByTestId, queryByTestId, queryByRole, queryByText } = await render(
        <SectionTrimOverlay {...panelProps} />
      );
      expect(getByTestId('section-trim-overlay')).toBeTruthy();
      expect(queryByTestId('section-expand-toggle')).toBeNull();
      expect(queryByTestId('section-trim-confirm')).toBeNull();
      expect(queryByTestId('section-trim-cancel')).toBeNull();
      expect(queryByRole('button', { name: 'sections.resetBounds' })).toBeNull();
      expect(queryByText('500 m')).toBeNull();
    });
  });

  /**
   * Scenario: a step button at the end of its range refuses the press, but its
   * chevron kept the primary colour, so it looked as live as its neighbour.
   *
   * Expected behaviour: a refused step reads disabled and draws at the disabled
   * opacity; a live one draws at full strength, its chevron in the secondary
   * icon ink.
   */

  describe('SectionTrimOverlay step buttons', () => {
    const props = {
      pointCount: 100,
      startIndex: 0,
      endIndex: 99,
      isSaving: false,
      onStartChange: jest.fn(),
      onEndChange: jest.fn(),
    };

    function chevronColour(button: ReactTestInstance) {
      return button.findAllByType(MaterialCommunityIcons)[0].props.color;
    }

    function drawnOpacity(button: ReactTestInstance) {
      return Object.assign({}, ...[button.props.style].flat(Infinity).filter(Boolean)).opacity;
    }

    vaultIt('greys the steps that cannot move and keeps the ones that can', async () => {
      const { getByRole } = await render(<SectionTrimOverlay {...props} />);
      const startEarlier = getByRole('button', { name: 'sections.trimStartEarlier' });
      const endLater = getByRole('button', { name: 'sections.trimEndLater' });
      const startLater = getByRole('button', { name: 'sections.trimStartLater' });

      for (const refused of [startEarlier, endLater]) {
        expect(refused).toBeDisabled();
        expect(drawnOpacity(refused)).toBe(opacity.disabled);
      }
      expect(startLater).not.toBeDisabled();
      expect(drawnOpacity(startLater)).toBe(1);
      expect(chevronColour(startLater)).toBe(colors.iconSecondary);
    });
  });

  /**
   * Scenario: on a short section the handles may close to fewer points than a
   * section can hold, and Save then failed in a dialog after the tap.
   *
   * Expected behaviour: Save is disabled while the kept range is under the
   * minimum, with the reason beside it; at the minimum it is live again.
   */

  describe('section trim minimum kept range', () => {
    const props = {
      pointCount: 60,
      startIndex: 10,
      endIndex: 13,
      trimmedDistance: 40,
      isSaving: false,
      canReset: false,
      onConfirm: jest.fn(),
      onCancel: jest.fn(),
      onReset: jest.fn(),
    };

    it('disables Save and names the reason when four points are kept', async () => {
      const onConfirm = jest.fn();
      const { getByTestId, getByText } = await render(
        <SectionTrimToolBar {...props} onConfirm={onConfirm} />
      );
      const save = getByTestId('section-trim-confirm');

      expect(save).toBeDisabled();
      expect(getByText('sections.trimTooShort')).toBeTruthy();
      await fireEvent.press(save);
      expect(onConfirm).not.toHaveBeenCalled();
    });

    it('enables Save with no reason when five points are kept', async () => {
      const onConfirm = jest.fn();
      const { getByTestId, queryByText } = await render(
        <SectionTrimToolBar {...props} endIndex={14} onConfirm={onConfirm} />
      );
      const save = getByTestId('section-trim-confirm');

      expect(save).not.toBeDisabled();
      expect(queryByText('sections.trimTooShort')).toBeNull();
      await fireEvent.press(save);
      expect(onConfirm).toHaveBeenCalledTimes(1);
    });

    it('holds the same minimum over a whole track', async () => {
      const { getByTestId, getByText } = await render(
        <SectionTrimToolBar {...props} storedStartIndex={5} storedEndIndex={40} />
      );

      expect(getByTestId('section-trim-confirm')).toBeDisabled();
      expect(getByText('sections.trimTooShort')).toBeTruthy();
    });
  });
});

vaultDescribe('sectionTrimOverlayGap', () => {
  beforeAll(() => {
    useVariant('react-i18next', 1);
    useVariant('@/shared/app', 1);
    useVariant('react-native-gesture-handler', 1);
  });

  /**
   * Scenario: a section's edit bounds handles are laid out on a phone-width track, and the start
   * handle is stepped towards the end handle.
   * Expected behaviour: the start stops one handle width short of the end once the track is
   * measured, so the two touch areas never cover each other.
   */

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
});
