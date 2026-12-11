/**
 * Scenario: the forward row holds only the record press, the reverse row holds a best text and
 * a press, so the leading content of the two rows is different widths.
 *
 * Expected behaviour: both leading slots take the wider width, so the average starts at one x on
 * every row.
 */

import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { i18n, initialiseI18n } from '@/i18n';
import { DirectionLines } from '@/features/routes/components/section/DirectionLines';
import type { FfiDirectionLine } from 'veloqrs';

jest.mock('veloqrs', () => require('../../__shared__/veloqrsStub').withOverrides());
jest.mock('@/shared/app', () => ({
  ...jest.requireActual('@/shared/app'),
  useMetricSystem: () => true,
}));

beforeAll(async () => {
  await initialiseI18n('en-AU');
  await i18n.changeLanguage('en-AU');
});

const line = (best: number, avg: number, record: boolean): FfiDirectionLine => ({
  bestTimeSecs: best,
  bestEstimated: false,
  bestIsRecord: record,
  avgTimeSecs: avg,
});

const layout = (width: number) => ({ nativeEvent: { layout: { x: 0, y: 0, width, height: 20 } } });

describe('direction lines average column', () => {
  it('gives every row the widest leading slot so the average shares one x', async () => {
    const { getByTestId } = await render(
      <DirectionLines
        forwardLine={{ ...line(409, 432, true), recordTimeSecs: 409, recordActivityId: 'a1' }}
        reverseLine={{ ...line(430, 450, false), recordTimeSecs: 418, recordActivityId: 'a2' }}
        basis="time"
        onShowRecord={jest.fn()}
      />
    );

    await act(async () => {
      fireEvent(getByTestId('section-direction-lead-forward'), 'layout', layout(60));
      fireEvent(getByTestId('section-direction-lead-reverse'), 'layout', layout(140));
    });

    const minWidth = (id: string) =>
      StyleSheet.flatten(getByTestId(id).props.style).minWidth as number;
    expect(minWidth('section-direction-lead-forward')).toBe(140);
    expect(minWidth('section-direction-lead-reverse')).toBe(140);
  });
});
