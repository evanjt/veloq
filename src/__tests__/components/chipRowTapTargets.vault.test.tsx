/**
 * Scenario: a chip that opens a choice or a linked section sits in a row of
 * small controls, and the athlete reads at the largest text size.
 *
 * Expected behaviour: each chip is drawn by the shared control, so its drawn
 * height plus its hit slop reaches `layout.minTapTarget`. Text only grows the
 * chip, so the floor holds at every text size.
 */

import React from 'react';
import { Animated, StyleSheet } from 'react-native';
import { render, screen } from '@testing-library/react-native';

import { TimerHeader } from '@/features/recording/components/TimerHeader';
import { SectionHistoryPanel } from '@/features/routes/components/section/SectionHistoryPanel';
import { NO_EVENT_DETAILS } from '@/features/routes/lib/sectionLedger';
import { layout } from '@/theme/layout';

jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysOnly());
jest.mock('@/features/recording/components/GpsSignalIndicator', () => ({
  GpsSignalIndicator: () => null,
}));
jest.mock('veloqrs', () => require('../__shared__/veloqrsStub').withOverrides({}));
jest.mock('react-native-iap', () => ({
  useIAP: () => ({
    connected: false,
    products: [],
    fetchProducts: jest.fn(),
    requestPurchase: jest.fn(),
    finishTransaction: jest.fn(),
  }),
  ErrorCode: { UserCancelled: 'user-cancelled' },
}));

type Slop = number | { top?: number; bottom?: number } | null | undefined;

function slopOn(slop: Slop, side: 'top' | 'bottom'): number {
  if (typeof slop === 'number') return slop;
  return slop?.[side] ?? 0;
}

/** The control's drawn minimum height plus the slop above and below it. */
function reachHeight(node: { props: { style?: unknown; hitSlop?: Slop } }): number {
  const resolved =
    typeof node.props.style === 'function'
      ? (node.props.style as (state: { pressed: boolean }) => unknown)({ pressed: false })
      : node.props.style;
  const style = StyleSheet.flatten(resolved as never) as Record<string, number | undefined>;
  const drawn = Math.max(style.height ?? 0, style.minHeight ?? 0);
  return drawn + slopOn(node.props.hitSlop, 'top') + slopOn(node.props.hitSlop, 'bottom');
}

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
