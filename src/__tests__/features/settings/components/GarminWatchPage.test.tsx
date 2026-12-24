/**
 * Scenario: an athlete opens the Garmin watch page in Settings, in or out of a lift.
 *
 * Expected behaviour: the page reads the link's one status from the phone's link owner and holds
 * nothing of its own. It names the watch and the plan, offers the store only for a field the watch
 * lacks, opens the steps only when something is missing, and keeps its test's answer past leaving.
 */
import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { FfiWatchAction, FfiWatchStage, type FfiWatchStatus } from 'veloqrs';

import { GarminWatchPage } from '@/features/settings/components/GarminWatchPage';
import {
  FIELD_STORE_IDS,
  LIFT_FIELD_APP_ID,
} from '@/shared/native/garminLiftField';

jest.mock('react-i18next', () => require('../../../__shared__/i18nMock').keysWithValues());

const LIFT_STORE_ID = 'f0e1d2c3-b4a5-4968-8776-655443322110';

type View = {
  status: FfiWatchStatus | null;
  unavailableReason: string | null;
  fields: {
    installed: Record<string, boolean>;
    versions: Record<string, number | null>;
    unknown: string[];
  } | null;
};
let mockView: View;
let mockHistory: unknown[];
let mockTest: unknown;
let mockListeners: (() => void)[] = [];
const mockRelease = jest.fn();
const mockHold = jest.fn();
const mockRun = jest.fn();
const mockOpenStore = jest.fn();

jest.mock('@/features/recording/light', () => ({
  holdWatchLink: () => mockHold(),
  getStrengthWatchView: () => mockView,
  getStrengthWatchHistory: () => mockHistory,
  getWatchTest: () => mockTest,
  subscribeStrengthWatch: (listener: () => void) => {
    mockListeners.push(listener);
    return () => {
      mockListeners = mockListeners.filter((held) => held !== listener);
    };
  },
  runWatchTest: () => mockRun(),
  restartWatchLink: jest.fn(),
  sendPlanNow: jest.fn(),
}));
jest.mock('@/shared/native/garminLiftField', () => ({
  ...jest.requireActual<typeof import('@/shared/native/garminLiftField')>(
    '@/shared/native/garminLiftField'
  ),
  FIELD_STORE_IDS: {},
}));
jest.mock('@/shared/native/garminWatch', () => ({
  openWatchStore: (id: string) => mockOpenStore(id),
}));

function status(over: Partial<FfiWatchStatus> = {}): FfiWatchStatus {
  return {
    stage: FfiWatchStage.PlanOnWatch,
    action: FfiWatchAction.Nothing,
    lastHeardAt: 1_700_000_000,
    fieldOpen: true,
    planOnWatch: true,
    fieldVersion: null,
    watchName: 'Forerunner 965',
    ...over,
  } as FfiWatchStatus;
}

const INSTALLED = { [LIFT_FIELD_APP_ID]: true };

function show(over: Partial<View> = {}) {
  mockView = {
    status: status(),
    unavailableReason: null,
    fields: { installed: INSTALLED, versions: {}, unknown: [] },
    ...over,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockListeners = [];
  mockHistory = [];
  mockTest = null;
  mockHold.mockReturnValue({ release: mockRelease, unavailable: null });
  delete FIELD_STORE_IDS.lift;
  show();
});

describe('GarminWatchPage', () => {
  it('shows the watch and the plan during a lift, with no in-use notice, and holds the link only while open', () => {
    const screen = render(<GarminWatchPage />);
    expect(screen.getByText('Forerunner 965')).toBeTruthy();
    expect(screen.getByTestId('watch-plan').props.children).toBe('garminWatch.planOnWatch');
    expect(screen.queryByTestId('watch-in-use')).toBeNull();
    expect(mockHold).toHaveBeenCalledTimes(1);
    expect(mockRelease).not.toHaveBeenCalled();
    screen.unmount();
    expect(mockRelease).toHaveBeenCalledTimes(1);
  });

  it('reads while the link has no status yet', () => {
    show({ status: null });
    const screen = render(<GarminWatchPage />);
    expect(screen.getByText('garminWatch.reading')).toBeTruthy();
  });

  it('shows the stage as the state line under the watch name', () => {
    show({ status: status({ stage: FfiWatchStage.FieldNotOpen, planOnWatch: false }) });
    const screen = render(<GarminWatchPage />);
    expect(screen.getByTestId('watch-stage').props.children).toBe('garminWatch.stage.fieldNotOpen');
    expect(screen.getByTestId('watch-plan').props.children).toBe('garminWatch.planNotOnWatch');
  });

  it('lists the one lift screen to install and no second screen', () => {
    show({ fields: { installed: { [LIFT_FIELD_APP_ID]: false }, versions: {}, unknown: [] } });
    const screen = render(<GarminWatchPage />);
    expect(screen.getByTestId('watch-field-state-lift')).toBeTruthy();
    expect(screen.queryByTestId('watch-field-state-sets')).toBeNull();
    expect(screen.queryByTestId('watch-store-sets')).toBeNull();
  });

  it('closes the steps when the screen is installed and opens them when it is missing', () => {
    const closed = render(<GarminWatchPage />);
    expect(closed.queryByTestId('watch-steps')).toBeNull();
    closed.unmount();

    show({ fields: { installed: { [LIFT_FIELD_APP_ID]: false }, versions: {}, unknown: [] } });
    const open = render(<GarminWatchPage />);
    expect(open.getByTestId('watch-steps')).toBeTruthy();
  });

  it('opens the steps while the lift screen is not open, and the row toggles them', () => {
    show({ status: status({ stage: FfiWatchStage.FieldNotOpen }) });
    const screen = render(<GarminWatchPage />);
    expect(screen.getByTestId('watch-steps')).toBeTruthy();
    fireEvent.press(screen.getByTestId('watch-steps-toggle'));
    expect(screen.queryByTestId('watch-steps')).toBeNull();
  });

  it('puts the store only on a field the watch lacks, under the store id', () => {
    FIELD_STORE_IDS.lift = LIFT_STORE_ID;
    const held = render(<GarminWatchPage />);
    expect(held.queryByTestId('watch-store-lift')).toBeNull();
    held.unmount();
    show({ fields: { installed: { [LIFT_FIELD_APP_ID]: false }, versions: {}, unknown: [] } });
    const screen = render(<GarminWatchPage />);
    fireEvent.press(screen.getByTestId('watch-store-lift'));
    expect(mockOpenStore).toHaveBeenCalledWith(LIFT_STORE_ID);
  });

  it('says a field with no store entry is not in the store, under its name, with no control', () => {
    show({ fields: { installed: { [LIFT_FIELD_APP_ID]: false }, versions: {}, unknown: [] } });
    const screen = render(<GarminWatchPage />);
    expect(screen.getByTestId('watch-field-state-lift').props.children).toBe(
      'garminWatch.notInStore'
    );
    expect(screen.queryByTestId('watch-store-lift')).toBeNull();
  });

  it('says a field the watch never answered is not read, and offers no store for it', () => {
    FIELD_STORE_IDS.lift = LIFT_STORE_ID;
    show({
      fields: {
        installed: { [LIFT_FIELD_APP_ID]: false },
        versions: {},
        unknown: [LIFT_FIELD_APP_ID],
      },
    });
    const screen = render(<GarminWatchPage />);
    expect(screen.getByTestId('watch-field-state-lift').props.children).toBe('garminWatch.notRead');
    expect(screen.queryByTestId('watch-store-lift')).toBeNull();
  });

  it('shows the version the field reports', () => {
    show({ status: status({ fieldVersion: '1.2.3' }) });
    const screen = render(<GarminWatchPage />);
    expect(screen.getByTestId('watch-field-state-lift').props.children).toContain('1.2.3');
  });

  it('says Garmin Connect is missing', () => {
    mockHold.mockReturnValue({ release: mockRelease, unavailable: 'notInstalled' });
    show({ status: null });
    const screen = render(<GarminWatchPage />);
    expect(screen.getByTestId('watch-no-garmin-connect')).toBeTruthy();
  });

  it('says Garmin Connect is not answering, by reason', () => {
    show({ status: null, unavailableReason: 'needsUpdate' });
    const screen = render(<GarminWatchPage />);
    expect(screen.getByTestId('watch-garmin-connect-not-answering')).toBeTruthy();
    expect(screen.getByText('garminWatch.needsUpdate')).toBeTruthy();
  });

  it('offers the status action as one row', () => {
    show({
      status: status({ stage: FfiWatchStage.PlanOnItsWay, action: FfiWatchAction.SendPlanAgain }),
    });
    const screen = render(<GarminWatchPage />);
    expect(screen.getByText('garminWatch.action.sendPlanAgain')).toBeTruthy();
  });

  it('says under the action that the watch waits for the phone to open, where the grant is refused', () => {
    show({
      status: status({ stage: FfiWatchStage.PlanOnWatch, action: FfiWatchAction.AllowNearby }),
    });
    const screen = render(<GarminWatchPage />);
    expect(screen.getByText('garminWatch.action.nearby')).toBeTruthy();
    expect(screen.getByTestId('watch-nearby-note')).toBeTruthy();
  });

  it('says nothing about the lock where the grant is held', () => {
    show({ status: status({ stage: FfiWatchStage.PlanOnWatch, action: FfiWatchAction.Nothing }) });
    const screen = render(<GarminWatchPage />);
    expect(screen.queryByTestId('watch-nearby-note')).toBeNull();
  });

  it('lists what the link did newest first', () => {
    mockHistory = [
      { at: 1_700_000_000_000, kind: 'state', state: 'connected' },
      { at: 1_700_000_005_000, kind: 'heard', message: 'hello' },
    ];
    const screen = render(<GarminWatchPage />);
    const lines = screen.getAllByText(/^garminWatch\.history\.(heard|state):/);
    expect(lines[0]?.props.children).toContain('hello');
    expect(lines[1]?.props.children).toContain('garminWatch.history.state');
    expect(screen.getByTestId('watch-history-0')).toBeTruthy();
  });

  it('shows the test result held by the link, so a remount still shows it', () => {
    mockTest = { kind: 'answered', ms: 120, version: '1.2.3' };
    const first = render(<GarminWatchPage />);
    expect(first.getByTestId('watch-test-result').props.children).toContain('120');
    first.unmount();
    const again = render(<GarminWatchPage />);
    expect(again.getByTestId('watch-test-result').props.children).toContain('1.2.3');
  });

  it('runs the test through the link owner', async () => {
    const screen = render(<GarminWatchPage />);
    await act(async () => {
      fireEvent.press(screen.getByTestId('watch-test-send'));
    });
    expect(mockRun).toHaveBeenCalledTimes(1);
  });
});
