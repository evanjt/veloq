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
});
