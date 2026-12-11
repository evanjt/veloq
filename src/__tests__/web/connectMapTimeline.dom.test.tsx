// Scenario: the map timeline's two thumbs, one of them on the same day as the other.
// Expected behaviour: each thumb is a slider of its own with its own name, a key moves only
// that thumb, and the pair handed back keeps the day the other thumb holds.

import { act, fireEvent, screen } from '@testing-library/react';
import { useState } from 'react';

import { MapTimeline } from '../../../web/connect/map/MapTimeline';
import { renderConnect } from '../__shared__/connectMantine';

const dayAt = (index: number) => `day ${index}`;

function Held(props: {
  start: readonly [number, number];
  onScrub: (a: number, b: number) => void;
}) {
  const [pair, setPair] = useState(props.start);
  return (
    <MapTimeline
      label="From – To"
      thumbLabels={['From', 'To']}
      dayCount={20}
      since={pair[0]}
      until={pair[1]}
      dayAt={dayAt}
      marks={[{ month: '2026-01', position: 0, active: true }]}
      locale="en-GB"
      disabled={false}
      onScrub={(a, b) => {
        setPair([a, b]);
        props.onScrub(a, b);
      }}
    />
  );
}

describe('the map timeline', () => {
  vaultIt('names each thumb and reads its day', () => {
    renderConnect(<Held start={[3, 12]} onScrub={() => {}} />);
    const from = screen.getByRole('slider', { name: 'From' });
    const to = screen.getByRole('slider', { name: 'To' });
    expect(from.getAttribute('aria-valuenow')).toBe('3');
    expect(to.getAttribute('aria-valuenow')).toBe('12');
    expect(from.getAttribute('aria-valuetext')).toBe('day 3');
    expect(to.getAttribute('aria-valuetext')).toBe('day 12');
  });

  it('moves only the thumb a key reaches when both share a day', () => {
    const onScrub = jest.fn();
    renderConnect(<Held start={[7, 7]} onScrub={onScrub} />);
    const from = screen.getByRole('slider', { name: 'From' });
    const to = screen.getByRole('slider', { name: 'To' });
    act(() => from.focus());
    fireEvent.keyDown(from, { key: 'ArrowLeft' });
    expect(onScrub).toHaveBeenLastCalledWith(6, 7);
    act(() => to.focus());
    fireEvent.keyDown(to, { key: 'ArrowRight' });
    expect(onScrub).toHaveBeenLastCalledWith(6, 8);
  });

  vaultIt('leaves the thumbs disabled while there are no days', () => {
    renderConnect(
      <MapTimeline
        label="From – To"
        thumbLabels={['From', 'To']}
        dayCount={1}
        since={0}
        until={1}
        dayAt={dayAt}
        marks={[]}
        locale="en-GB"
        disabled
        onScrub={() => {}}
      />
    );
    for (const name of ['From', 'To']) {
      expect(screen.getByRole('slider', { name }).getAttribute('data-disabled')).not.toBeNull();
    }
  });
});
