import { fireEvent, render, within } from '@testing-library/react-native';
import { ManualEntryForm } from '@/features/recording/components/ManualEntryForm';
import { useRecordingStore } from '@/features/recording/stores/RecordingStore';
import { navigateTo } from '@/shared/app/navigation';
import { useMetricSystem } from '@/shared/app/useMetricSystem';
import { AccessibilityInfo, Platform, ScrollView } from 'react-native';
import type { ReactTestInstance } from 'react-test-renderer';
import { inStack } from '@/__tests__/__shared__/testStack';
import { ScreenScrollView } from '@/shared/ui/ScreenScrollView';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => require('@/__tests__/__shared__/i18nMock').keysWithValues(),
    () => require('@/__tests__/__shared__/i18nMock').keysOnly(),
  ])
);

jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));

jest.mock('@/shared/app/navigation', () => ({ navigateTo: jest.fn() }));

jest.mock('@/shared/app/useMetricSystem', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/useMetricSystem', [
    () => ({ useMetricSystem: jest.fn(() => true) }),
    () => jest.requireActual('@/shared/app/useMetricSystem'),
    () => ({ useMetricSystem: () => true }),
  ])
);

const metric = jest.mocked(useMetricSystem);

function continueWith(fields: { duration?: string; distance?: string; hr?: string }) {
  const view = render(<ManualEntryForm activityType="Run" bottomPadding={0} />);
  if (fields.duration != null)
    fireEvent.changeText(view.getByTestId('manual-entry-duration'), fields.duration);
  if (fields.distance != null)
    fireEvent.changeText(view.getByTestId('manual-entry-distance'), fields.distance);
  if (fields.hr != null) fireEvent.changeText(view.getByTestId('manual-entry-hr'), fields.hr);
  fireEvent.press(view.getByTestId('manual-entry-continue'));
  return view;
}

function reviewParams(): Record<string, string | undefined> {
  expect(navigateTo).toHaveBeenCalledTimes(1);
  return (jest.mocked(navigateTo).mock.calls[0]![0] as { params: Record<string, string> }).params;
}

const originalOS = Platform.OS;

let announce: jest.SpyInstance;

function liveRegionOf(node: ReactTestInstance): string | undefined {
  for (let at: ReactTestInstance | null = node; at; at = at.parent) {
    if (at.props.accessibilityLiveRegion) return at.props.accessibilityLiveRegion;
  }
  return undefined;
}

afterAll(settleVariants);

describe('manualEntryDecimalInput', () => {
  beforeAll(() => {
    useVariant('react-i18next', 0);
    useVariant('@/shared/app/useMetricSystem', 0);
  });

  beforeEach(() => {
    jest.clearAllMocks();
    metric.mockReturnValue(true);
    useRecordingStore.getState().reset();
  });

  it('carries a decimal comma into review as the whole value', () => {
    continueWith({ duration: '45,5', distance: '10,5', hr: '150' });

    const params = reviewParams();
    expect(params.durationSeconds).toBe('2730');
    expect(params.distance).toBe('10500');
    expect(params.avgHr).toBe('150');
  });

  it('refuses a number it cannot read whole rather than truncating it', () => {
    const view = continueWith({ duration: '45', distance: '10,5,1' });

    expect(navigateTo).not.toHaveBeenCalled();
    expect(view.getByText(/^recording\.distanceInvalid/)).toBeTruthy();
  });

  it('refuses a duration with trailing text', () => {
    const view = continueWith({ duration: '45min' });

    expect(navigateTo).not.toHaveBeenCalled();
    expect(view.getByText(/^recording\.durationRequired/)).toBeTruthy();
  });

  it('reads the distance in miles for an imperial athlete and saves metres', () => {
    metric.mockReturnValue(false);
    const view = continueWith({ duration: '60', distance: '10,5' });

    expect(view.getByTestId('manual-entry-distance').props.accessibilityLabel).toContain(
      '"unit":"mi"'
    );
    expect(reviewParams().distance).toBe('16898');
  });

  vaultIt('labels the distance in kilometres for a metric athlete', () => {
    const view = render(<ManualEntryForm activityType="Run" bottomPadding={0} />);

    expect(view.getByTestId('manual-entry-distance').props.accessibilityLabel).toContain(
      '"unit":"km"'
    );
  });

  it('caps the distance in the unit the athlete reads', () => {
    metric.mockReturnValue(false);
    continueWith({ duration: '600', distance: '999' });
    expect(Number(reviewParams().distance)).toBe(1607735);

    jest.clearAllMocks();
    continueWith({ duration: '600', distance: '999,5' });
    expect(navigateTo).not.toHaveBeenCalled();
  });

  vaultIt('offers a decimal pad for decimals and a number pad for heart rate', () => {
    const view = render(<ManualEntryForm activityType="Run" bottomPadding={0} />);

    expect(view.getByTestId('manual-entry-duration').props.keyboardType).toBe('decimal-pad');
    expect(view.getByTestId('manual-entry-distance').props.keyboardType).toBe('decimal-pad');
    expect(view.getByTestId('manual-entry-hr').props.keyboardType).toBe('number-pad');
  });
});

describe('manualEntryFieldErrors', () => {
  beforeAll(() => {
    useVariant('react-i18next', 1);
    useVariant('@/shared/app/useMetricSystem', 1);
  });

  /**
   * Scenario: Continue on the manual entry form with a blank duration or an
   * impossible heart rate showed red text no screen reader heard.
   *
   * Expected behaviour: each refused field carries its error under it in a polite
   * live region, the error rides on the field itself, and iOS announces it.
   */

  beforeEach(() => {
    jest.clearAllMocks();
    useRecordingStore.getState().reset();
    announce = jest
      .spyOn(AccessibilityInfo, 'announceForAccessibility')
      .mockImplementation(() => {});
  });

  afterEach(() => {
    Platform.OS = originalOS;
    announce.mockRestore();
  });

  it('says a blank duration is refused, in a live region on the field', async () => {
    Platform.OS = 'android';
    const view = await render(inStack(<ManualEntryForm activityType="Yoga" bottomPadding={0} />));
    await fireEvent.press(view.getByTestId('manual-entry-continue'));

    const error = view.getByTestId('manual-entry-duration-error');
    expect(error).toHaveTextContent('recording.durationRequired');
    expect(liveRegionOf(error)).toBe('polite');
    expect(view.getByTestId('manual-entry-duration').props.accessibilityHint).toBe(
      'recording.durationRequired'
    );
    expect(navigateTo).not.toHaveBeenCalled();
  });

  vaultIt('announces a refused heart rate on iOS', async () => {
    Platform.OS = 'ios';
    const view = await render(inStack(<ManualEntryForm activityType="Yoga" bottomPadding={0} />));
    await fireEvent.changeText(view.getByTestId('manual-entry-duration'), '30');
    await fireEvent.changeText(view.getByTestId('manual-entry-hr'), '400');
    await fireEvent.press(view.getByTestId('manual-entry-continue'));

    expect(view.getByTestId('manual-entry-hr-error')).toHaveTextContent('recording.hrInvalid');
    expect(view.queryByTestId('manual-entry-duration-error')).toBeNull();
    expect(announce).toHaveBeenCalledWith('recording.hrInvalid');
  });

  it('says a distance past 999 is refused and clears it once edited', async () => {
    const view = await render(inStack(<ManualEntryForm activityType="Yoga" bottomPadding={0} />));
    await fireEvent.changeText(view.getByTestId('manual-entry-duration'), '30');
    await fireEvent.changeText(view.getByTestId('manual-entry-distance'), '1200');
    await fireEvent.press(view.getByTestId('manual-entry-continue'));
    expect(view.getByTestId('manual-entry-distance-error')).toHaveTextContent(
      'recording.distanceInvalid'
    );

    await fireEvent.changeText(view.getByTestId('manual-entry-distance'), '12');
    expect(view.queryByTestId('manual-entry-distance-error')).toBeNull();
  });
});

describe('manualEntryFormKeyboard', () => {
  beforeAll(() => {
    useVariant('react-i18next', 1);
    useVariant('@/shared/app/useMetricSystem', 1);
  });

  /**
   * Scenario: an athlete logs a session by hand and types into the heart rate, the last field, with
   * the Continue button under it.
   *
   * Expected behaviour: every field and the button sit on the screen scroll view that clears the
   * keyboard, and a tap on Continue with the keyboard up reaches the button. The form pads its own
   * bottom edge, so the system adds no content inset to it.
   */

  vaultDescribe('manualEntryFormKeyboard', () => {
    it('keeps every field and Continue on the scroll view that clears the keyboard', async () => {
      const view = await render(<ManualEntryForm activityType="Yoga" bottomPadding={0} />);
      const scroll = within(view.UNSAFE_getByType(ScreenScrollView));

      for (const id of [
        'manual-entry-duration',
        'manual-entry-distance',
        'manual-entry-hr',
        'manual-entry-continue',
      ]) {
        expect(scroll.getByTestId(id)).toBeTruthy();
      }
      const props = view.UNSAFE_getByType(ScrollView).props;
      expect(props.keyboardShouldPersistTaps).toBe('handled');
      expect(props.contentInsetAdjustmentBehavior).toBe('never');
    });
  });

  describe('manualEntryKeepsStoppedRide', () => {
    beforeEach(() => {
      jest.clearAllMocks();
      useRecordingStore.getState().reset();
    });

    it('keeps a stopped ride and sends the athlete back to review', async () => {
      useRecordingStore.getState().startRecording('Ride', 'gps');
      useRecordingStore.getState().addLap();
      useRecordingStore.getState().stopRecording();
      const before = useRecordingStore.getState();
      const view = await render(inStack(<ManualEntryForm activityType="Yoga" bottomPadding={0} />));
      await fireEvent.changeText(view.getByTestId('manual-entry-duration'), '30');
      await fireEvent.press(view.getByTestId('manual-entry-continue'));

      expect(useRecordingStore.getState().activityType).toBe('Ride');
      expect(useRecordingStore.getState().status).toBe('stopped');
      expect(useRecordingStore.getState().streams).toBe(before.streams);
      expect(useRecordingStore.getState().laps).toBe(before.laps);
      expect(navigateTo).toHaveBeenCalledWith('/recording/review');
    });
  });
});

describe('manualEntryNameOnReview', () => {
  beforeAll(() => {
    useVariant('react-i18next', 1);
    useVariant('@/shared/app/useMetricSystem', 2);
  });

  /**
   * Scenario: an athlete logs a session by hand. The form takes the figures, Continue opens the
   * review, and the review is where the session is named, annotated and saved.
   *
   * Expected behaviour: the form asks for no name and no notes, so they are asked for once; a name
   * and notes the form was opened with still reach the review; and the review saves the name typed
   * there.
   */

  beforeEach(() => {
    jest.clearAllMocks();
    useRecordingStore.getState().reset();
  });

  it('asks for the figures only, leaving the name and notes to the review', async () => {
    const view = await render(<ManualEntryForm activityType="Rowing" bottomPadding={0} />);

    expect(view.queryByTestId('manual-entry-name')).toBeNull();
    expect(view.queryByTestId('manual-entry-notes')).toBeNull();
    expect(view.queryByLabelText('recording.activityName')).toBeNull();
    expect(view.queryByLabelText('recording.notes')).toBeNull();
    expect(view.getByTestId('manual-entry-duration')).toBeTruthy();
    expect(view.getByTestId('manual-entry-continue')).toBeTruthy();
  });

  it('opens the review with no name or notes of its own', async () => {
    const view = await render(<ManualEntryForm activityType="Rowing" bottomPadding={0} />);
    await fireEvent.changeText(view.getByTestId('manual-entry-duration'), '40');
    await fireEvent.press(view.getByTestId('manual-entry-continue'));

    const params = reviewParams();
    expect(params.durationSeconds).toBe('2400');
    expect(params.name).toBeUndefined();
    expect(params.notes).toBeUndefined();
  });

  it('carries a name and notes it was opened with on to the review', async () => {
    const view = await render(
      <ManualEntryForm
        activityType="WeightTraining"
        bottomPadding={0}
        prefill={{ name: 'Kettlebell circuit', durationMinutes: '25', notes: 'Swing × 3' }}
      />
    );
    await fireEvent.press(view.getByTestId('manual-entry-continue'));

    const params = reviewParams();
    expect(params.name).toBe('Kettlebell circuit');
    expect(params.notes).toBe('Swing × 3');
    expect(params.durationSeconds).toBe('1500');
  });
});
