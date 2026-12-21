import React, { useState } from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { PreviewParamPanel } from '@/features/routes/components/preview/PreviewParamPanel';
import { DETECTION_PRESETS } from '@/features/routes/lib/detectionParams';
import ParamEditorSheet from '@/app/sheets/param-editor';
import { GroupingParamPanel } from '@/features/routes/components/preview/GroupingParamPanel';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('expo-router', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-router', [
    () => ({
      ...jest.requireActual('expo-router'),
      router: {
        push: ({ params }: { params: { request: string } }) => mockSetRoute(params.request),
        canGoBack: () => true,
        back: () => mockSetRoute(null),
      },
      useLocalSearchParams: () => ({ request: mockRequest }),
    }),
    () => jest.requireActual('expo-router'),
  ])
);

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => ({
      ...jest.requireActual('react-i18next'),
      useTranslation: () => ({
        t: (key: string, vars?: Record<string, unknown>) =>
          vars ? `${key}:${Object.values(vars).join(',')}` : key,
      }),
    }),
    () => require('@/__tests__/__shared__/i18nMock').keysWithValues(),
    () => require('@/__tests__/__shared__/i18nMock').keysOnly(),
  ])
);

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app', [
    () => ({
      useTheme: () => ({ isDark: false }),
      useMetricSystem: () => true,
    }),
    () => ({
      useTheme: () => ({ isDark: false }),
      useMetricSystem: () => mockIsMetric,
    }),
    () => ({
      ...jest.requireActual('@/shared/app'),
      useTheme: () => ({ isDark: false }),
      useMetricSystem: () => mockMetric,
    }),
  ])
);

jest.mock('@/shared/app/useTheme', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/app/useTheme',
    [
      () => jest.requireActual('@/shared/app/useTheme'),
      () => ({
        useTheme: () => ({ isDark: false }),
      }),
      () => ({ useTheme: () => ({ isDark: false }) }),
    ],
    1
  )
);

jest.mock('@/shared/app/useMetricSystem', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/app/useMetricSystem',
    [
      () => jest.requireActual('@/shared/app/useMetricSystem'),
      () => ({
        useMetricSystem: () => mockIsMetric,
      }),
      () => ({ useMetricSystem: () => mockMetric }),
    ],
    1
  )
);

let mockSetRoute: (request: string | null) => void = () => {};

let mockRequest: string | undefined;

function renderWithSheet(panel: React.ReactElement) {
  function Harness() {
    const [request, setRequest] = useState<string | null>(null);
    mockSetRoute = setRequest;
    mockRequest = request ?? undefined;
    return (
      <>
        {panel}
        {request ? <ParamEditorSheet key={request} /> : null}
      </>
    );
  }
  return render(<Harness />);
}

const params = {
  proximityThreshold: 200,
  minSectionLength: 150,
  maxSectionLength: 200000,
  minActivities: 2,
  divergenceThreshold: 0.15,
};

async function panel(overrides: Partial<typeof params> = {}) {
  const onChange = jest.fn();
  const view = await renderWithSheet(
    <PreviewParamPanel params={{ ...params, ...overrides }} onChange={onChange} />
  );
  return { ...view, onChange };
}

let mockIsMetric = false;

let mockMetric = false;

afterAll(settleVariants);

describe('previewParamEditor', () => {
  beforeAll(() => {
    useVariant('expo-router', 0);
    useVariant('react-i18next', 0);
    useVariant('@/shared/app', 0);
    useVariant('@/shared/app/useTheme', 0);
    useVariant('@/shared/app/useMetricSystem', 0);
  });

  /**
   * Scenario: the five sliders reach only the range the detector was validated
   * over, and there was no other way to set a parameter. An athlete who wants to
   * try a 500 km ceiling, or a split sensitivity past where the detector stops
   * distinguishing, had nowhere to type it and no way to set all five at once.
   *
   * Expected behaviour: the caption opens a numeric editor that takes a value
   * past the slider and says when the detector will stop telling it apart, and
   * three presets set all five fields together.
   */

  describe('typing a parameter', () => {
    it('opens on the caption and starts from the value already set', async () => {
      const { getByTestId, queryByTestId } = await panel();

      expect(queryByTestId('param-editor')).toBeNull();
      void fireEvent.press(getByTestId('param-edit-maxSectionLength'));

      expect(getByTestId('param-editor-input').props.value).toBe('200');
    });

    it('takes a value past the slider, which is the reason it exists', async () => {
      const { getByTestId, onChange } = await panel();

      void fireEvent.press(getByTestId('param-edit-maxSectionLength'));
      await fireEvent.changeText(getByTestId('param-editor-input'), '500');
      await fireEvent.press(getByTestId('param-editor-save'));

      await waitFor(() =>
        expect(onChange).toHaveBeenCalledWith({
          ...params,
          maxSectionLength: 500000,
        })
      );
    });

    it('refuses a value the detector could not be given, and changes nothing', async () => {
      const { getByTestId, onChange } = await panel();

      void fireEvent.press(getByTestId('param-edit-minSectionLength'));
      await fireEvent.changeText(getByTestId('param-editor-input'), 'wide');
      await fireEvent.press(getByTestId('param-editor-save'));

      expect(onChange).not.toHaveBeenCalled();
      expect(getByTestId('param-editor')).toBeTruthy();
    });

    it('leaves the value alone when the edit is cancelled', async () => {
      const { getByTestId, queryByTestId, onChange } = await panel();

      void fireEvent.press(getByTestId('param-edit-minActivities'));
      await fireEvent.changeText(getByTestId('param-editor-input'), '7');
      await fireEvent.press(getByTestId('param-editor-cancel'));

      expect(onChange).not.toHaveBeenCalled();
      expect(queryByTestId('param-editor')).toBeNull();
    });
  });

  describe('the presets', () => {
    it('set all five fields at once', async () => {
      const { getByTestId, onChange } = await panel();

      await fireEvent.press(getByTestId('preset-strict'));

      expect(onChange).toHaveBeenCalledWith(DETECTION_PRESETS.strict);
    });
  });

  describe('a run in flight', () => {
    it('closes the editor and the presets, not just the sliders', async () => {
      const { getByTestId, queryByTestId } = await renderWithSheet(
        <PreviewParamPanel params={params} onChange={jest.fn()} disabled />
      );

      void fireEvent.press(getByTestId('param-edit-minActivities'));
      expect(queryByTestId('param-editor')).toBeNull();
      expect(getByTestId('preset-strict').props.accessibilityState.disabled).toBe(true);
    });
  });
});

describe('paramEditorUnits', () => {
  beforeAll(() => {
    useVariant('expo-router', 0);
    useVariant('react-i18next', 0);
    useVariant('@/shared/app', 1);
    useVariant('@/shared/app/useTheme', 1);
    useVariant('@/shared/app/useMetricSystem', 1);
  });

  /**
   * Scenario: an imperial athlete opened a parameter editor captioned in feet or
   * miles and was asked for metres, with the range note in metres too.
   *
   * Expected behaviour: both editors show, bound and take the value in the
   * athlete's unit, and the value saved is metres.
   */

  beforeEach(() => {
    mockIsMetric = false;
  });

  describe('the section parameter editor', () => {
    it('shows feet, bounds in feet and saves metres for an imperial athlete', async () => {
      const onChange = jest.fn();
      const { getByTestId, getByText } = await renderWithSheet(
        <PreviewParamPanel params={params} onChange={onChange} />
      );

      void fireEvent.press(getByTestId('param-edit-proximityThreshold'));
      expect(getByTestId('param-editor-input').props.value).toBe('656');
      expect(getByText('settings.sectionParamRange:328 ft,984 ft')).toBeTruthy();

      await fireEvent.changeText(getByTestId('param-editor-input'), '500');
      await fireEvent.press(getByTestId('param-editor-save'));

      await waitFor(() =>
        expect(onChange).toHaveBeenCalledWith({
          ...params,
          proximityThreshold: 152,
        })
      );
    });

    it('edits the long ceiling in miles', async () => {
      const onChange = jest.fn();
      const { getByTestId } = await renderWithSheet(
        <PreviewParamPanel params={params} onChange={onChange} />
      );

      void fireEvent.press(getByTestId('param-edit-maxSectionLength'));
      expect(getByTestId('param-editor-input').props.value).toBe('124.27');
      await fireEvent.changeText(getByTestId('param-editor-input'), '10');
      await fireEvent.press(getByTestId('param-editor-save'));

      await waitFor(() =>
        expect(onChange).toHaveBeenCalledWith({
          ...params,
          maxSectionLength: 16093,
        })
      );
    });

    it('saving an editor left untouched keeps the stored metres exactly', async () => {
      const onChange = jest.fn();
      const { getByTestId } = await renderWithSheet(
        <PreviewParamPanel params={params} onChange={onChange} />
      );

      void fireEvent.press(getByTestId('param-edit-maxSectionLength'));
      await fireEvent.press(getByTestId('param-editor-save'));

      expect(onChange).not.toHaveBeenCalledWith(
        expect.objectContaining({ maxSectionLength: 199998 })
      );
    });

    it('leaves metres alone for a metric athlete and the visit count unitless', async () => {
      mockIsMetric = true;
      const { getByTestId, getByText } = await renderWithSheet(
        <PreviewParamPanel params={params} onChange={jest.fn()} />
      );

      void fireEvent.press(getByTestId('param-edit-proximityThreshold'));
      expect(getByTestId('param-editor-input').props.value).toBe('200');
      expect(getByText('settings.sectionParamRange:100 m,300 m')).toBeTruthy();
    });

    it('keeps the visit count and divergence free of a unit', async () => {
      const { getByTestId, getByText } = await renderWithSheet(
        <PreviewParamPanel params={params} onChange={jest.fn()} />
      );

      void fireEvent.press(getByTestId('param-edit-minActivities'));
      expect(getByTestId('param-editor-input').props.value).toBe('2');
      expect(getByText('settings.sectionParamRange:2,10')).toBeTruthy();
    });
  });

  describe('the grouping parameter editor', () => {
    it('shows feet and saves metres for the endpoint distance', async () => {
      const onChange = jest.fn();
      const grouping = { minMatchPercentage: 55, endpointThreshold: 250 };
      const { getByTestId, getByText } = await renderWithSheet(
        <GroupingParamPanel params={grouping} onChange={onChange} />
      );

      void fireEvent.press(getByTestId('grouping-edit-endpointThreshold'));
      expect(getByTestId('grouping-editor-input').props.value).toBe('820');
      expect(getByText('settings.sectionParamRange:591 ft,984 ft')).toBeTruthy();

      await fireEvent.changeText(getByTestId('grouping-editor-input'), '1000');
      await fireEvent.press(getByTestId('grouping-editor-save'));

      await waitFor(() =>
        expect(onChange).toHaveBeenCalledWith({
          ...grouping,
          endpointThreshold: 305,
        })
      );
    });
  });
});
