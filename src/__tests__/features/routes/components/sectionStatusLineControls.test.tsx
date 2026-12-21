import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { SectionTrimToolBar } from '@/features/routes/components/SectionTrimOverlay';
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
