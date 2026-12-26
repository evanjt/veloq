/**
 * Scenario: a lifter taps a set's number in the live strength list and edits it in a sheet.
 *
 * Expected behaviour: a stepper tap reaches the engine at once, typed digits reach it once when
 * the sheet closes, whichever way it closes, and the sheet settles so the list re-reads.
 */
import React from 'react';
import { Platform } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { FfiLiveStrengthSession } from 'veloqrs';

import StrengthSetSheet from '@/app/sheets/strength-set';
import { openSheet } from '@/shared/app/sheetRequest';
import { getEngine } from '@/shared/native/engine';

jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));

const mockPush = jest.fn();
const mockBack = jest.fn();
let mockParams: { request?: string } = {};
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  router: {
    push: (...a: unknown[]) => mockPush(...a),
    canGoBack: () => true,
    back: () => mockBack(),
  },
  useLocalSearchParams: () => mockParams,
}));

jest.mock('@expo/vector-icons', () =>
  require('@/__tests__/__shared__/setupStandIns').vectorIconsStandIn()
);

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params ? `${key}:${Object.values(params).join(',')}` : key,
    i18n: { language: 'en-GB' },
  }),
}));

const { strength } = jest.requireMock('veloqrs') as { strength: Record<string, jest.Mock> };

function liveSession(
  set: Record<string, unknown>,
  exercise: Record<string, unknown> = {}
): FfiLiveStrengthSession {
  return {
    id: 'live-1',
    weightUnit: 0,
    begun: true,
    exercises: [
      {
        category: 0,
        name: 1,
        labelKey: 'bench_press',
        displayName: 'Bench Press',
        equipment: 'barbell',
        oneSided: false,
        weighted: true,
        timed: false,
        sets: [{ warmUp: false, done: false, needsValue: false, ...set }],
        ...exercise,
      },
    ],
    groups: [],
    currentExercise: 0,
    currentSet: 0,
    notes: [],
  } as unknown as FfiLiveStrengthSession;
}

function sessionWithSets(count: number): FfiLiveStrengthSession {
  return liveSession(
    {},
    {
      sets: Array.from({ length: count }, () => ({
        warmUp: false,
        done: false,
        needsValue: false,
        reps: 8,
        weightKg: 40,
        displayWeight: 40,
      })),
    }
  );
}

async function open(
  session: FfiLiveStrengthSession,
  field: 'weight' | 'reps' | 'time' = 'reps',
  ending = false,
  set = 0
) {
  strength.getLiveStrengthSession.mockReturnValue(session);
  strength.editLiveStrengthSession.mockReturnValue({ session, carriedTo: [] });
  const result = openSheet('sheets/strength-set', {
    exercise: 0,
    set,
    field,
    ...(ending ? { ending } : {}),
  });
  mockParams = { request: mockPush.mock.calls.at(-1)[0].params.request };
  const view = await render(<StrengthSetSheet />);
  return { result, view };
}

const type = (...keys: string[]) => {
  for (const key of keys) fireEvent.press(screen.getByTestId(`strength-set-key-${key}`));
};

const edits = () => strength.editLiveStrengthSession.mock.calls.map((call) => call[0]);

beforeEach(() => {
  jest.clearAllMocks();
  Object.values(strength).forEach((mock) => mock.mockReset());
});

describe('strength set sheet', () => {
  it('sends one SetReps of 12 on Done and settles selected', async () => {
    const { result } = await open(liveSession({ reps: 8, weightKg: 40, displayWeight: 40 }));
    type('1', '2');
    expect(edits()).toEqual([]);
    await act(async () => {
      fireEvent.press(screen.getByTestId('strength-set-done'));
    });
    expect(edits()).toEqual([
      expect.objectContaining({ kind: 'SetReps', exercise: 0, set: 0, value: 12 }),
    ]);
    await expect(result).resolves.toEqual({ kind: 'selected', value: true });
  });

  it('sends a stepper tap at once', async () => {
    await open(liveSession({ reps: 8, weightKg: 40, displayWeight: 40 }), 'weight');
    fireEvent.press(screen.getByTestId('strength-set-plus'));
    expect(edits()).toEqual([
      expect.objectContaining({ kind: 'StepWeight', exercise: 0, set: 0, value: 1 }),
    ]);
  });

  it('says which later sets a step carried to, and drops it on a change that carries to none', async () => {
    const session = sessionWithSets(4);
    await open(session, 'weight', false, 1);
    strength.editLiveStrengthSession.mockReturnValue({ session, carriedTo: [2, 3] });
    fireEvent.press(screen.getByTestId('strength-set-plus'));
    expect(screen.getByText('strength.recorder.setCarriedPair:3,4')).toBeTruthy();
    strength.editLiveStrengthSession.mockReturnValue({ session, carriedTo: [] });
    fireEvent.press(screen.getByTestId('strength-set-plus'));
    expect(screen.queryByText(/strength\.recorder\.setCarried/)).toBeNull();
  });

  it('asks the athlete to check a set the watch file filled, and says nothing of one they did', async () => {
    await open(liveSession({ reps: 10, fromWatchFile: true }));
    expect(screen.getByText('strength.recorder.setFromWatchFile')).toBeTruthy();
  });

  it('shows no watch file line on a set the phone heard', async () => {
    await open(liveSession({ reps: 10, fromWatchFile: false }));
    expect(screen.queryByText('strength.recorder.setFromWatchFile')).toBeNull();
  });

  it.each([
    [[2], 'strength.recorder.setCarriedOne:3'],
    [[2, 3], 'strength.recorder.setCarriedPair:3,4'],
    [[2, 3, 4], 'strength.recorder.setCarriedRange:3,5'],
  ])('words the sets a step carried to %j as %s', async (carriedTo, line) => {
    const session = sessionWithSets(5);
    await open(session, 'weight', false, 1);
    strength.editLiveStrengthSession.mockReturnValue({ session, carriedTo });
    fireEvent.press(screen.getByTestId('strength-set-plus'));
    expect(screen.getByText(line)).toBeTruthy();
  });

  it('sends one SetReps of 60 when closed by Back after typing 6, 0', async () => {
    const { result, view } = await open(liveSession({ reps: 8, weightKg: 40, displayWeight: 40 }));
    type('6', '0');
    await act(async () => {
      view.unmount();
    });
    expect(edits()).toEqual([
      expect.objectContaining({ kind: 'SetReps', exercise: 0, set: 0, value: 60 }),
    ]);
    await expect(result).resolves.toEqual({ kind: 'cancelled' });
  });

  it('keeps the sheet open with the field error when the engine refuses on Done', async () => {
    const { result } = await open(liveSession({ reps: 8, weightKg: 40, displayWeight: 40 }));
    strength.editLiveStrengthSession.mockImplementation(() => {
      throw new Error('refused');
    });
    type('9');
    await act(async () => {
      fireEvent.press(screen.getByTestId('strength-set-done'));
    });
    expect(screen.getByTestId('strength-set-error')).toBeTruthy();
    expect(mockBack).not.toHaveBeenCalled();
    let settled = false;
    result.then(() => (settled = true));
    await Promise.resolve();
    expect(settled).toBe(false);
  });

  it('sends typed digits when the field is switched, once', async () => {
    await open(liveSession({ reps: 8, weightKg: 40, displayWeight: 40 }));
    type('5');
    fireEvent.press(screen.getByTestId('strength-set-field-weight'));
    expect(edits()).toEqual([
      expect.objectContaining({ kind: 'SetReps', exercise: 0, set: 0, value: 5 }),
    ]);
  });

  it('types a held time from the right, 1, 3, 0 reading 1:30', async () => {
    await open(liveSession({ durationSecs: 30 }, { weighted: false, timed: true }), 'time');
    type('1', '3', '0');
    await act(async () => {
      fireEvent.press(screen.getByTestId('strength-set-done'));
    });
    expect(edits()).toEqual([
      expect.objectContaining({ kind: 'SetDuration', exercise: 0, set: 0, value: 90 }),
    ]);
  });

  describe('ending a set', () => {
    const confirm = () =>
      act(async () => {
        fireEvent.press(screen.getByTestId('strength-set-done'));
      });

    it('closes without a count when the set becomes done elsewhere meanwhile', async () => {
      const { result } = await open(liveSession({ reps: 6, weightKg: 40 }), 'reps', true);
      expect(mockBack).not.toHaveBeenCalled();
      strength.getLiveStrengthSession.mockReturnValue(
        liveSession({ reps: 6, weightKg: 40, done: true })
      );
      const channel = (getEngine()?.subscribe as unknown as jest.Mock).mock.calls.filter(
        ([event]: [string]) => event === 'strength'
      );
      await act(async () => {
        for (const [, callback] of channel) callback(undefined);
      });
      expect(mockBack).toHaveBeenCalled();
      expect(edits()).toEqual([]);
      void result;
    });

    it('settles the planned reps untouched and sends no edit', async () => {
      const { result } = await open(liveSession({ reps: 6, weightKg: 40 }), 'reps', true);
      await confirm();
      expect(edits()).toEqual([]);
      await expect(result).resolves.toEqual({ kind: 'selected', value: 6 });
    });

    it('settles the reps stepped from 6 to 4 and sends no edit', async () => {
      const { result } = await open(liveSession({ reps: 6, weightKg: 40 }), 'reps', true);
      fireEvent.press(screen.getByTestId('strength-set-minus'));
      fireEvent.press(screen.getByTestId('strength-set-minus'));
      expect(screen.getByTestId('strength-set-value').props.children).toBe('4');
      expect(edits()).toEqual([]);
      await confirm();
      expect(edits()).toEqual([]);
      await expect(result).resolves.toEqual({ kind: 'selected', value: 4 });
    });

    it('does not step reps below zero', async () => {
      const { result } = await open(liveSession({ reps: 1 }), 'reps', true);
      for (let i = 0; i < 3; i += 1) fireEvent.press(screen.getByTestId('strength-set-minus'));
      await confirm();
      await expect(result).resolves.toEqual({ kind: 'selected', value: 0 });
    });

    it('settles typed digits as the count done', async () => {
      const { result } = await open(liveSession({ reps: 6 }), 'reps', true);
      type('1', '2');
      await confirm();
      expect(edits()).toEqual([]);
      await expect(result).resolves.toEqual({ kind: 'selected', value: 12 });
    });

    it('steps a timed set in seconds from the planned time', async () => {
      const { result } = await open(
        liveSession({ durationSecs: 30 }, { weighted: false, timed: true }),
        'time',
        true
      );
      fireEvent.press(screen.getByTestId('strength-set-plus'));
      await confirm();
      expect(edits()).toEqual([]);
      await expect(result).resolves.toEqual({ kind: 'selected', value: 35 });
    });

    it('sends nothing and settles cancelled when closed by Back after typing', async () => {
      const { result, view } = await open(liveSession({ reps: 6 }), 'reps', true);
      type('9');
      await act(async () => {
        view.unmount();
      });
      expect(edits()).toEqual([]);
      await expect(result).resolves.toEqual({ kind: 'cancelled' });
    });

    it('offers the weight beside the count for a weighted set', async () => {
      await open(liveSession({ reps: 6, weightKg: 40, displayWeight: 40 }), 'reps', true);
      expect(screen.getByTestId('strength-set-field-weight')).toBeTruthy();
      expect(screen.getByTestId('strength-set-field-reps')).toBeTruthy();
      expect(screen.queryByTestId('strength-set-add-weight')).toBeNull();
    });

    it('offers Add weight and no switch for an unweighted set', async () => {
      await open(liveSession({ reps: 6 }, { weighted: false }), 'reps', true);
      expect(screen.queryByTestId('strength-set-field-weight')).toBeNull();
      expect(screen.getByTestId('strength-set-add-weight')).toBeTruthy();
    });

    it('steps the weight at once, keeps the count stepped, and settles the count', async () => {
      const { result } = await open(
        liveSession({ reps: 6, weightKg: 40, displayWeight: 40 }),
        'reps',
        true
      );
      fireEvent.press(screen.getByTestId('strength-set-minus'));
      fireEvent.press(screen.getByTestId('strength-set-field-weight'));
      fireEvent.press(screen.getByTestId('strength-set-plus'));
      expect(edits()).toEqual([
        expect.objectContaining({ kind: 'StepWeight', exercise: 0, set: 0, value: 1 }),
      ]);
      fireEvent.press(screen.getByTestId('strength-set-field-reps'));
      expect(screen.getByTestId('strength-set-value').props.children).toBe('5');
      await confirm();
      expect(edits()).toEqual([
        expect.objectContaining({ kind: 'StepWeight', exercise: 0, set: 0, value: 1 }),
      ]);
      await expect(result).resolves.toEqual({ kind: 'selected', value: 5 });
    });

    it('sends typed weight once when the field is left, and the count still settles on Done', async () => {
      const { result } = await open(
        liveSession({ reps: 6, weightKg: 40, displayWeight: 40 }),
        'reps',
        true
      );
      fireEvent.press(screen.getByTestId('strength-set-field-weight'));
      type('5', '0');
      fireEvent.press(screen.getByTestId('strength-set-field-reps'));
      expect(edits()).toEqual([
        expect.objectContaining({ kind: 'SetWeightEntered', exercise: 0, set: 0, value: 50 }),
      ]);
      await confirm();
      expect(edits()).toHaveLength(1);
      await expect(result).resolves.toEqual({ kind: 'selected', value: 6 });
    });

    describe('left alone', () => {
      beforeEach(() => {
        jest.useFakeTimers();
      });
      afterEach(() => {
        jest.useRealTimers();
      });

      const elapse = (ms: number) =>
        act(async () => {
          jest.advanceTimersByTime(ms);
        });

      it('confirms the shown count after 10 seconds with no touch', async () => {
        const { result } = await open(liveSession({ reps: 6, weightKg: 40 }), 'reps', true);
        let settled: unknown = null;
        result.then((value) => (settled = value));
        await elapse(9_999);
        expect(settled).toBeNull();
        await elapse(1);
        expect(settled).toEqual({ kind: 'selected', value: 6 });
        expect(edits()).toEqual([]);
      });

      it('shows the count left in the confirm label, 3 at 7 seconds', async () => {
        await open(liveSession({ reps: 6 }), 'reps', true);
        expect(screen.getByTestId('strength-set-done-label').props.children).toBe(
          'strength.recorder.confirmSetCountdown:10'
        );
        await elapse(7_000);
        expect(screen.getByTestId('strength-set-done-label').props.children).toBe(
          'strength.recorder.confirmSetCountdown:3'
        );
      });

      it('reads its accessibility text once, at the full count, not each second', async () => {
        await open(liveSession({ reps: 6 }), 'reps', true);
        await elapse(7_000);
        expect(screen.getByTestId('strength-set-done').props.accessibilityLabel).toBe(
          'strength.recorder.confirmSetCountdownAccessible:10'
        );
      });

      it('a stepper tap at 4 seconds stops the count for good and restores Confirm', async () => {
        const { result } = await open(liveSession({ reps: 6 }), 'reps', true);
        let settled = false;
        result.then(() => (settled = true));
        await elapse(4_000);
        expect(screen.getByTestId('strength-set-done-label').props.children).toBe(
          'strength.recorder.confirmSetCountdown:6'
        );
        fireEvent.press(screen.getByTestId('strength-set-plus'));
        expect(screen.getByTestId('strength-set-done-label').props.children).toBe(
          'strength.recorder.confirmSet'
        );
        await elapse(20_000);
        expect(settled).toBe(false);
        expect(screen.getByTestId('strength-set-done-label').props.children).toBe(
          'strength.recorder.confirmSet'
        );
      });

      it('a keypad press stops the count, so nothing settles after 20 seconds', async () => {
        const { result } = await open(liveSession({ reps: 6 }), 'reps', true);
        let settled = false;
        result.then(() => (settled = true));
        await elapse(4_000);
        type('2');
        await elapse(20_000);
        expect(settled).toBe(false);
        expect(edits()).toEqual([]);
      });

      it('closing by Back while counting settles nothing', async () => {
        const { result, view } = await open(liveSession({ reps: 6 }), 'reps', true);
        await elapse(3_000);
        await act(async () => {
          view.unmount();
        });
        await expect(result).resolves.toEqual({ kind: 'cancelled' });
        expect(edits()).toEqual([]);
      });
    });
  });

  describe('on Android', () => {
    const originalOS = Platform.OS;
    beforeEach(() => {
      Platform.OS = 'android';
    });
    afterEach(() => {
      Platform.OS = originalOS;
    });

    it('sends the typed count from the Done button below the keypad', async () => {
      const { result } = await open(liveSession({ reps: 8, weightKg: 40, displayWeight: 40 }));
      type('1', '2');
      await act(async () => {
        fireEvent.press(screen.getByTestId('strength-set-done'));
      });
      expect(edits()).toEqual([
        expect.objectContaining({ kind: 'SetReps', exercise: 0, set: 0, value: 12 }),
      ]);
      await expect(result).resolves.toEqual({ kind: 'selected', value: true });
    });

    it('settles the count of an ended set from its Done button', async () => {
      const { result } = await open(liveSession({ reps: 6 }), 'reps', true);
      await act(async () => {
        fireEvent.press(screen.getByTestId('strength-set-done'));
      });
      await expect(result).resolves.toEqual({ kind: 'selected', value: 6 });
    });

    it('goes back from its Cancel button', async () => {
      await open(liveSession({ reps: 8, weightKg: 40, displayWeight: 40 }));
      fireEvent.press(screen.getByTestId('strength-set-cancel'));
      expect(mockBack).toHaveBeenCalled();
      expect(edits()).toEqual([]);
    });
  });
});
