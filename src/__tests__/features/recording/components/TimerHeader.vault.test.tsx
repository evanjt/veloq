import React from 'react';
import { Animated, StyleSheet, AccessibilityInfo, Platform } from 'react-native';
import { render, screen, within } from '@testing-library/react-native';
import { TimerHeader } from '@/features/recording/components/TimerHeader';
import { SectionHistoryPanel } from '@/features/routes/components/section/SectionHistoryPanel';
import { NO_EVENT_DETAILS } from '@/features/routes/lib/sectionLedger';
import { layout } from '@/theme/layout';
import { colors, recording, layout as layoutTimerHeaderControlNames } from '@/theme';
import { initialiseI18n } from '@/i18n';
import { StatusSlot } from '@/features/recording/components/StatusSlot';
import { selectStatusMessage } from '@/features/recording/lib/statusSlot';
import { reach } from '@/__tests__/__shared__/tapReach';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => require('@/__tests__/__shared__/i18nMock').keysOnly(),
    () => jest.requireActual('react-i18next'),
  ])
);

jest.mock('@/features/recording/components/GpsSignalIndicator', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/recording/components/GpsSignalIndicator',
    [
      () => ({
        GpsSignalIndicator: () => null,
      }),
      () => ({
        GpsSignalIndicator: () => {
          mockIndicatorRender();
          return null;
        },
      }),
    ]
  )
);

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub').withOverrides({}));

jest.mock('react-native-iap', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-native-iap', [
    () => ({
      useIAP: () => ({
        connected: false,
        products: [],
        fetchProducts: jest.fn(),
        requestPurchase: jest.fn(),
        finishTransaction: jest.fn(),
      }),
      ErrorCode: { UserCancelled: 'user-cancelled' },
    }),
    () => ({ useIAP: () => ({}), ErrorCode: {} }),
  ])
);

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app', [
    () => jest.requireActual('@/shared/app'),
    () => ({
      ...jest.requireActual('@/shared/app'),
      useTheme: () => ({ isDark: mockIsDark }),
    }),
  ])
);

jest.mock('@/features/recording/lib/statusSlot', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/recording/lib/statusSlot', [
    () => jest.requireActual('@/features/recording/lib/statusSlot'),
    () => {
      const actual = jest.requireActual('@/features/recording/lib/statusSlot');
      return { ...actual, selectStatusMessage: jest.fn(actual.selectStatusMessage) };
    },
  ])
);

type Slop = number | { top?: number; bottom?: number } | null | undefined;

function slopOn(slop: Slop, side: 'top' | 'bottom'): number {
  if (typeof slop === 'number') return slop;
  return slop?.[side] ?? 0;
}

function reachHeight(node: { props: { style?: unknown; hitSlop?: Slop } }): number {
  const resolved =
    typeof node.props.style === 'function'
      ? (node.props.style as (state: { pressed: boolean }) => unknown)({ pressed: false })
      : node.props.style;
  const style = StyleSheet.flatten(resolved as never) as Record<string, number | undefined>;
  const drawn = Math.max(style.height ?? 0, style.minHeight ?? 0);
  return drawn + slopOn(node.props.hitSlop, 'top') + slopOn(node.props.hitSlop, 'bottom');
}

let mockIsDark = false;

const props = {
  currentActivityType: 'Ride' as never,
  statusPulse: new Animated.Value(1),
  mode: 'gps' as never,
  accuracy: 4,
  autoPaused: false,
  isLocked: false,
  textPrimary: '#000',
  textSecondary: '#666',
  onOpenTypePicker: () => {},
  onLock: () => {},
};

function dotColour(): string {
  return StyleSheet.flatten(screen.getByTestId('recording-status-dot').props.style)
    .backgroundColor as string;
}

const mockIndicatorRender = jest.fn();

const announce = jest.mocked(AccessibilityInfo.announceForAccessibility);

const SLOT = {
  backgroundTrackingWarning: null,
  gpsWarning: null,
  sensorIssue: null,
  splitBanner: null,
  onDismissGpsWarning: () => {},
};

const HEADER = {
  currentActivityType: 'Ride' as never,
  status: 'recording' as const,
  statusPulse: new Animated.Value(1),
  mode: 'gps' as const,
  accuracy: 4,
  autoPaused: false,
  isLocked: false,
  textPrimary: '#000',
  textSecondary: '#666',
  onOpenTypePicker: () => {},
  onLock: () => {},
};

async function drawHeader({ isLocked = false }: { isLocked?: boolean } = {}) {
  await render(
    <TimerHeader
      currentActivityType={'Ride' as never}
      status={'recording' as never}
      statusPulse={new Animated.Value(1)}
      mode={'gps' as never}
      accuracy={4}
      autoPaused={false}
      isLocked={isLocked}
      textPrimary="#000"
      textSecondary="#666"
      onOpenTypePicker={jest.fn()}
      onLock={jest.fn()}
    />
  );
}

afterAll(settleVariants);

describe('chipRowTapTargets', () => {
  beforeAll(() => {
    useVariant('react-i18next', 0);
    useVariant('@/features/recording/components/GpsSignalIndicator', 0);
    useVariant('react-native-iap', 0);
    useVariant('@/shared/app', 0);
    useVariant('@/features/recording/lib/statusSlot', 0);
  });

  /**
   * Scenario: a chip that opens a choice or a linked section sits in a row of
   * small controls, and the athlete reads at the largest text size.
   *
   * Expected behaviour: each chip is drawn by the shared control, so its drawn
   * height plus its hit slop reaches `layout.minTapTarget`. Text only grows the
   * chip, so the floor holds at every text size.
   */

  /** The control's drawn minimum height plus the slop above and below it. */

  describe('chip rows reach the tap-target floor', () => {
    it('holds the recording sport chip to the minimum height', async () => {
      await render(
        <TimerHeader
          currentActivityType={'Ride' as never}
          status={'recording' as never}
          statusPulse={new Animated.Value(1)}
          mode={'gps' as never}
          accuracy={4}
          autoPaused={false}
          isLocked={false}
          textPrimary="#000"
          textSecondary="#666"
          onOpenTypePicker={jest.fn()}
          onLock={jest.fn()}
        />
      );

      expect(reachHeight(screen.getByTestId('recording-type-badge'))).toBeGreaterThanOrEqual(
        layout.minTapTarget
      );
    });

    it('holds every split target chip in a section history row to the minimum height', async () => {
      await render(
        <SectionHistoryPanel
          isDark={false}
          history={[
            {
              id: 7,
              at: '2026-08-22 00:00:00',
              kind: 'split',
              details: {
                ...NO_EVENT_DETAILS,
                splitInto: [
                  { id: 'east', name: 'Harbour East', available: true },
                  { id: 'west', name: 'Harbour West', available: true },
                ],
              },
              geometryVersion: null,
            },
          ]}
          versions={[]}
          pinnedVersion={null}
          shownVersion={null}
          onShowVersion={jest.fn()}
          onRevert={jest.fn()}
          onUnpin={jest.fn()}
        />
      );

      for (const id of ['east', 'west']) {
        expect(
          reachHeight(screen.getByTestId(`section-history-split-into-${id}`))
        ).toBeGreaterThanOrEqual(layout.minTapTarget);
      }
    });
  });
});

describe('recordingDotTone', () => {
  beforeAll(() => {
    useVariant('react-i18next', 1);
    useVariant('@/features/recording/components/GpsSignalIndicator', 0);
    useVariant('react-native-iap', 1);
    useVariant('@/shared/app', 1);
    useVariant('@/features/recording/lib/statusSlot', 0);
  });

  /**
   * Scenario: the REC dot is the one mark on the recording screen that says a
   * ride is being recorded, and the record role is the colour every other
   * recording surface wears.
   *
   * Expected behaviour: while recording the dot is the theme's `recording` tone,
   * never the error red, and paused keeps the warning mark.
   */

  beforeAll(async () => {
    await initialiseI18n('en-GB');
  });

  describe('the REC dot', () => {
    it.each(['light', 'dark'] as const)(
      'wears the %s recording tone while recording',
      async (theme) => {
        mockIsDark = theme === 'dark';
        await render(<TimerHeader {...props} status={'recording' as never} />);

        expect(dotColour()).toBe(recording[theme]);
        expect(dotColour()).not.toBe(colors.errorText);
      }
    );

    it.each(['light', 'dark'] as const)(
      'keeps the warning mark while paused in %s',
      async (theme) => {
        mockIsDark = theme === 'dark';
        await render(<TimerHeader {...props} status={'paused' as never} />);

        expect(dotColour()).toBe(colors.warningFill);
      }
    );
  });
});

describe('recordingHeaderMemo', () => {
  beforeAll(() => {
    useVariant('react-i18next', 1);
    useVariant('@/features/recording/components/GpsSignalIndicator', 1);
    useVariant('react-native-iap', 0);
    useVariant('@/shared/app', 0);
    useVariant('@/features/recording/lib/statusSlot', 1);
  });

  /**
   * Scenario: the recording screen updates from store changes while the clock
   * updates only the elapsed time within the header.
   *
   * Expected behaviour: a render that changes nothing either of them reads leaves
   * both alone.
   */

  // The header's GPS indicator imports the shared UI barrel, which reaches the
  // engine and the billing module. This test is about React's reconciliation, so
  // the indicator is cut at its own edge rather than the whole chain stubbed.

  // `StatusSlot` imports the shared app barrel, which reaches the engine and the
  // billing module through it.

  describe('the parts of the recording screen the clock does not touch', () => {
    it('holds the header against a render that changed nothing it reads', async () => {
      const onLock = jest.fn();
      const onOpenTypePicker = jest.fn();
      const props = {
        currentActivityType: 'Ride' as never,
        status: 'recording' as never,
        statusPulse: new Animated.Value(1),
        mode: 'gps' as never,
        accuracy: 4,
        autoPaused: false,
        isLocked: false,
        textPrimary: '#000',
        textSecondary: '#666',
        onOpenTypePicker,
        onLock,
      };

      mockIndicatorRender.mockClear();
      const { rerender } = await render(<TimerHeader {...props} />);
      const rendersAfterMount = mockIndicatorRender.mock.calls.length;
      await rerender(<TimerHeader {...props} />);

      expect(rendersAfterMount).toBeGreaterThan(0);
      expect(mockIndicatorRender.mock.calls.length).toBe(rendersAfterMount);
    });

    it('renders the header again when what it reads changes', async () => {
      const props = {
        currentActivityType: 'Ride' as never,
        status: 'recording' as never,
        statusPulse: new Animated.Value(1),
        mode: 'gps' as never,
        accuracy: 4,
        autoPaused: false,
        isLocked: false,
        textPrimary: '#000',
        textSecondary: '#666',
        onOpenTypePicker: jest.fn(),
        onLock: jest.fn(),
      };
      mockIndicatorRender.mockClear();
      const { rerender } = await render(<TimerHeader {...props} />);
      const rendersAfterMount = mockIndicatorRender.mock.calls.length;
      await rerender(<TimerHeader {...props} accuracy={12} />);

      expect(mockIndicatorRender.mock.calls.length).toBeGreaterThan(rendersAfterMount);
    });

    it('holds the status slot against a render that changed nothing it reads', async () => {
      const select = selectStatusMessage as jest.Mock;
      const props = {
        backgroundTrackingWarning: null,
        gpsWarning: 'Weak GPS',
        sensorIssue: null,
        splitBanner: null,
        onDismissGpsWarning: jest.fn(),
      };
      select.mockClear();
      const { rerender } = await render(<StatusSlot {...props} />);
      const rendersAfterMount = select.mock.calls.length;
      await rerender(<StatusSlot {...props} />);
      expect(select.mock.calls.length).toBe(rendersAfterMount);

      await rerender(<StatusSlot {...props} gpsWarning="Lost GPS" />);
      expect(select.mock.calls.length).toBeGreaterThan(rendersAfterMount);
    });
  });
});

describe('recordingStatusAnnouncements', () => {
  beforeAll(() => {
    useVariant('react-i18next', 1);
    useVariant('@/features/recording/components/GpsSignalIndicator', 0);
    useVariant('react-native-iap', 0);
    useVariant('@/shared/app', 0);
    useVariant('@/features/recording/lib/statusSlot', 0);
  });

  /**
   * Scenario: a rider with a screen reader has the phone mounted or pocketed, so
   * the recording screen's state changes reach them as speech or not at all.
   *
   * Expected behaviour: each change is spoken once, on iOS through an
   * announcement and on Android through a live region on the view that changed.
   * A lost signal or a dropped sensor interrupts, the rest wait their turn.
   */

  beforeAll(async () => {
    await initialiseI18n('en-GB');
  });

  beforeEach(() => {
    announce.mockClear();
    Platform.OS = 'ios';
  });

  describe('the status slot speaks what it shows', () => {
    it('interrupts with a lost GPS signal, once', () => {
      const { getByTestId, rerender } = render(
        <StatusSlot {...SLOT} gpsWarning="GPS signal lost" />
      );
      rerender(<StatusSlot {...SLOT} gpsWarning="GPS signal lost" />);

      expect(announce.mock.calls).toEqual([['GPS signal lost']]);
      expect(getByTestId('status-slot-gps').props.accessibilityLiveRegion).toBe('assertive');
    });

    it('interrupts with a dropped sensor', () => {
      const { getByTestId } = render(<StatusSlot {...SLOT} sensorIssue="Heart rate lost" />);

      expect(announce.mock.calls).toEqual([['Heart rate lost']]);
      expect(getByTestId('status-slot-sensor').props.accessibilityLiveRegion).toBe('assertive');
    });

    it('speaks a split in words rather than its abbreviations, and politely', () => {
      const splitBanner = {
        text: 'km 3 · 5:12 /km',
        spoken: 'Kilometre 3, 5 minutes 12 seconds per kilometre',
      };
      const { getByTestId } = render(<StatusSlot {...SLOT} splitBanner={splitBanner} />);

      expect(announce.mock.calls).toEqual([['Kilometre 3, 5 minutes 12 seconds per kilometre']]);
      expect(getByTestId('status-slot-split').props.accessibilityLiveRegion).toBe('polite');
    });

    it('speaks the next message when a higher one replaces a split', () => {
      const splitBanner = { text: 'km 3 · 5:12 /km', spoken: 'Kilometre 3' };
      const { rerender } = render(<StatusSlot {...SLOT} splitBanner={splitBanner} />);
      rerender(<StatusSlot {...SLOT} splitBanner={splitBanner} gpsWarning="GPS signal lost" />);

      expect(announce.mock.calls).toEqual([['Kilometre 3'], ['GPS signal lost']]);
    });

    it('says nothing when there is nothing to show', () => {
      render(<StatusSlot {...SLOT} />);
      expect(announce).not.toHaveBeenCalled();
    });

    it('leaves speaking to the live region on Android', () => {
      Platform.OS = 'android';
      render(<StatusSlot {...SLOT} gpsWarning="GPS signal lost" />);
      expect(announce).not.toHaveBeenCalled();
    });
  });

  describe('the timer header speaks the recording state', () => {
    it('announces an auto-pause once', () => {
      const { getByTestId, rerender } = render(<TimerHeader {...HEADER} />);
      announce.mockClear();

      rerender(<TimerHeader {...HEADER} status="paused" autoPaused />);
      rerender(<TimerHeader {...HEADER} status="paused" autoPaused accuracy={8} />);

      expect(announce.mock.calls).toEqual([['Auto-paused. Waiting for movement']]);
      expect(getByTestId('recording-autopause').props.accessibilityLiveRegion).toBe('polite');
    });

    it('announces a manual pause and the resume after it', () => {
      const { getByTestId, rerender } = render(<TimerHeader {...HEADER} />);
      announce.mockClear();

      rerender(<TimerHeader {...HEADER} status="paused" />);
      rerender(<TimerHeader {...HEADER} status="recording" />);

      expect(announce.mock.calls).toEqual([['Paused'], ['Recording']]);
      expect(getByTestId('recording-status').props.accessibilityLiveRegion).toBe('polite');
    });

    it('speaks Not started once on the screen waiting for Start', () => {
      const { getByTestId, rerender } = render(<TimerHeader {...HEADER} status="idle" />);
      rerender(<TimerHeader {...HEADER} status="idle" accuracy={8} />);

      expect(announce.mock.calls).toEqual([['Not started']]);
      expect(getByTestId('recording-status-idle').props.children).toBe('Not started');
    });
  });
});

describe('recordingStatusSpoken', () => {
  beforeAll(() => {
    useVariant('react-i18next', 1);
    useVariant('@/features/recording/components/GpsSignalIndicator', 0);
    useVariant('react-native-iap', 1);
    useVariant('@/shared/app', 0);
    useVariant('@/features/recording/lib/statusSlot', 0);
  });

  /**
   * Scenario: the recording header prints the abbreviation REC while recording,
   * which a screen reader spells out or reads as a word it does not know.
   *
   * Expected behaviour: the badge is named "Recording" while the screen still
   * prints the short form.
   */

  beforeAll(async () => {
    await initialiseI18n('en-GB');
  });

  describe('the recording status badge', () => {
    it('is named Recording while the screen prints REC', async () => {
      await render(<TimerHeader {...props} status={'recording' as never} />);

      const badge = screen.getByText('REC');
      expect(badge.props.accessibilityLabel).toBe('Recording');
    });

    it('keeps the paused word as it reads', async () => {
      await render(<TimerHeader {...props} status={'paused' as never} />);

      expect(screen.queryByLabelText('Recording')).toBeNull();
    });
  });

  describe('the elapsed clock', () => {
    it('reads in the secondary ink at full strength while auto-pause holds it', async () => {
      await render(<TimerHeader {...props} autoPaused status={'recording' as never} />);

      const clock = StyleSheet.flatten(screen.getByTestId('recording-timer').props.style);
      expect(clock.color).toBe(props.textSecondary);
      expect(clock.opacity).toBeUndefined();
    });

    it('reads in the primary ink while it runs', async () => {
      await render(<TimerHeader {...props} status={'recording' as never} />);

      expect(StyleSheet.flatten(screen.getByTestId('recording-timer').props.style).color).toBe(
        props.textPrimary
      );
    });
  });
});

describe('timerHeaderControlNames', () => {
  beforeAll(() => {
    useVariant('react-i18next', 0);
    useVariant('@/features/recording/components/GpsSignalIndicator', 0);
    useVariant('react-native-iap', 0);
    useVariant('@/shared/app', 0);
    useVariant('@/features/recording/lib/statusSlot', 0);
  });

  /**
   * Scenario: a screen reader user on the recording screen meets the sport badge,
   * drawn as a glyph and a sport name.
   * Expected behaviour: the badge says that pressing it changes the sport.
   */

  // The close button imports the shared app barrel, which reaches the engine and
  // the billing module through it.

  describe('the recording sport badge', () => {
    it('tells a screen reader the sport badge changes the sport', async () => {
      await drawHeader();

      expect(screen.getByTestId('recording-type-badge').props.accessibilityLabel).toBe(
        'recording.changeType: activityTypes.Ride'
      );
    });

    it('reaches the platform tap-target minimum with its drawn size and hit slop', async () => {
      await drawHeader();

      expect(reach(screen.getByTestId('recording-type-badge')).height).toBeGreaterThanOrEqual(
        layoutTimerHeaderControlNames.minTapTarget
      );
    });

    it('keeps the lock toggle at the platform tap-target minimum', async () => {
      await drawHeader();

      expect(reach(screen.getByTestId('recording-lock-toggle')).width).toBeGreaterThanOrEqual(
        layoutTimerHeaderControlNames.minTapTarget
      );
      expect(reach(screen.getByTestId('recording-lock-toggle')).height).toBeGreaterThanOrEqual(
        layoutTimerHeaderControlNames.minTapTarget
      );
    });

    it('refuses a press while the controls are locked', async () => {
      await drawHeader({ isLocked: true });

      expect(screen.getByTestId('recording-type-badge').props.accessibilityState.disabled).toBe(
        true
      );
    });
  });
});

describe('idleTimerRow', () => {
  beforeAll(() => {
    useVariant('react-i18next', 0);
    useVariant('@/features/recording/components/GpsSignalIndicator', 0);
    useVariant('react-native-iap', 0);
    useVariant('@/shared/app', 0);
    useVariant('@/features/recording/lib/statusSlot', 0);
  });

  /**
   * Scenario: the recording screen waiting for Start has a Close link, the clock
   * and the lock, and the athlete reads the header from its top row down.
   *
   * Expected behaviour: while idle, Close sits on the timer row beside the clock,
   * so the header's left side is one row. Once recording, the row holds the clock
   * alone.
   */

  it('names the idle state beside the clock with no recording dot', async () => {
    await render(<TimerHeader {...props} status={'idle' as never} />);

    expect(screen.getByTestId('recording-status-idle')).toBeTruthy();
    expect(screen.queryByTestId('recording-status-dot')).toBeNull();
  });

  it('shows no idle state once recording', async () => {
    await render(<TimerHeader {...props} status={'recording' as never} />);

    expect(screen.queryByTestId('recording-status-idle')).toBeNull();
  });

  it('puts Close on the timer row beside the clock while idle', async () => {
    await render(<TimerHeader {...props} status={'idle' as never} />);

    const row = screen.getByTestId('recording-timer-row');
    expect(within(row).getByTestId('recording-close')).toBeTruthy();
    expect(within(row).getByTestId('recording-timer')).toBeTruthy();
  });

  it('keeps Close off the timer row once recording', async () => {
    await render(<TimerHeader {...props} status={'recording' as never} />);

    const row = screen.getByTestId('recording-timer-row');
    expect(within(row).queryByTestId('recording-close')).toBeNull();
    expect(within(row).getByTestId('recording-timer')).toBeTruthy();
  });
});
