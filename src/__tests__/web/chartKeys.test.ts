/**
 * Scenario: a chart is driven from the keyboard alone.
 *
 * Expected behaviour: + shows the middle half of the domain and - one step wider,
 * Shift with an arrow grows a range from the cursor, Enter
 * zooms to the range or picks the sample under the cursor, 0 or Backspace
 * resets, Home, End, PageUp and PageDown move the cursor inside the samples,
 * Escape clears the range and then the cursor, and a chart with no samples
 * handles nothing.
 */

import { chartKey, zoomIn, zoomOut, type KeyState } from '../../../web/connect/charts/scale';

const at = (n: number): KeyState => ({ at: n, anchor: null });
const press = (
  state: KeyState,
  key: string,
  options: { shift?: boolean; pick?: boolean; count?: number } = {}
) => chartKey(state, key, options.shift ?? false, options.count ?? 20, options.pick ?? false);

describe('chartKey', () => {
  it('grows a range from the cursor with Shift+ArrowRight and zooms on Enter', () => {
    const one = press(at(3), 'ArrowRight', { shift: true });
    const two = press(one.state, 'ArrowRight', { shift: true });
    expect(two.state.at).toBe(5);
    expect(two.range).toEqual({ from: 3, to: 5 });
    expect(press(two.state, 'Enter').effect).toEqual({ zoom: { from: 3, to: 5 } });
  });

  it('shrinks and flips the range when Shift+ArrowLeft passes the anchor', () => {
    let state = at(5);
    state = press(state, 'ArrowLeft', { shift: true }).state;
    state = press(state, 'ArrowLeft', { shift: true }).state;
    expect(press(state, 'ArrowLeft', { shift: true }).range).toEqual({ from: 2, to: 5 });
    const back = press(press(at(5), 'ArrowRight', { shift: true }).state, 'ArrowLeft', {
      shift: true,
    });
    const past = press(press(back.state, 'ArrowLeft', { shift: true }).state, 'ArrowLeft', {
      shift: true,
    });
    expect(past.range).toEqual({ from: 3, to: 5 });
  });

  vaultIt('a plain arrow drops the range', () => {
    const grown = press(at(3), 'ArrowRight', { shift: true });
    const moved = press(grown.state, 'ArrowRight');
    expect(moved.range).toBeNull();
    expect(moved.state.at).toBe(5);
  });

  vaultIt('resets on 0 and Backspace', () => {
    expect(press(at(3), '0').effect).toBe('reset');
    expect(press(at(3), 'Backspace').effect).toBe('reset');
  });

  it('steps the zoom on + and -, with or without a cursor', () => {
    expect(press(at(3), '+')).toMatchObject({ effect: 'zoomIn', handled: true });
    expect(press(at(3), '-')).toMatchObject({ effect: 'zoomOut', handled: true });
    const idle = { at: null, anchor: null };
    expect(press(idle, '+').effect).toBe('zoomIn');
    expect(press(idle, '-').effect).toBe('zoomOut');
    expect(press(at(3), '+').state).toEqual(at(3));
  });

  it('Enter picks the cursor index on a chart with picking and no range', () => {
    expect(press(at(7), 'Enter', { pick: true }).effect).toEqual({ pick: 7 });
    expect(press(at(7), 'Enter').effect).toBeNull();
    expect(press({ at: null, anchor: null }, 'Enter', { pick: true }).effect).toBeNull();
  });

  vaultIt('Home and End clamp to the ends', () => {
    expect(press(at(7), 'Home').state.at).toBe(0);
    expect(press(at(7), 'End').state.at).toBe(19);
  });

  vaultIt('PageUp and PageDown step by a tenth of the samples inside the ends', () => {
    expect(press(at(7), 'PageDown').state.at).toBe(9);
    expect(press(at(7), 'PageUp').state.at).toBe(5);
    expect(press(at(19), 'PageDown').state.at).toBe(19);
    expect(press(at(0), 'PageUp').state.at).toBe(0);
    expect(press(at(1), 'PageDown', { count: 5 }).state.at).toBe(2);
  });

  vaultIt('Escape clears the range, then the cursor', () => {
    const grown = press(at(3), 'ArrowRight', { shift: true });
    const first = press(grown.state, 'Escape');
    expect(first.range).toBeNull();
    expect(first.state.at).toBe(4);
    expect(press(first.state, 'Escape').state.at).toBeNull();
  });

  vaultIt('an arrow with no cursor starts at the near end', () => {
    expect(press({ at: null, anchor: null }, 'ArrowRight').state.at).toBe(0);
    expect(press({ at: null, anchor: null }, 'ArrowLeft').state.at).toBe(19);
  });

  vaultIt('handles nothing on an empty chart', () => {
    for (const key of ['ArrowRight', 'Home', 'End', 'PageUp', 'Enter', 'Escape', '+', '-'])
      expect(press({ at: null, anchor: null }, key, { count: 0, pick: true }).handled).toBe(false);
  });

  vaultIt('a single sample stays put and a one-sample range zooms nothing', () => {
    const one = press({ at: null, anchor: null }, 'ArrowRight', { count: 1 });
    expect(one.state.at).toBe(0);
    const grown = press(one.state, 'ArrowRight', { shift: true, count: 1 });
    expect(grown.state.at).toBe(0);
    expect(press(grown.state, 'Enter', { count: 1 }).effect).toBeNull();
  });

  vaultIt('leaves unrelated keys alone', () => {
    expect(press(at(3), 'a').handled).toBe(false);
  });
});

describe('zoomIn and zoomOut', () => {
  it('halves the domain about its middle and doubles it back, clamped to the full range', () => {
    expect(zoomIn([0, 100])).toEqual([25, 75]);
    expect(zoomOut([25, 75], [0, 100])).toBeNull();
    expect(zoomOut([40, 60], [0, 100])).toEqual([30, 70]);
    expect(zoomOut([0, 20], [0, 100])).toEqual([0, 40]);
    expect(zoomIn([5, 5])).toEqual([5, 5]);
  });

  it('steps out of a zoom taken from the full range back to the full range, in log space too', () => {
    const full: [number, number] = [Math.log(1), Math.log(3600)];
    expect(zoomOut(zoomIn(full), full)).toBeNull();
  });

  vaultIt('keeps a zoom that is not yet the full range', () => {
    expect(zoomOut([0, 40], [0, 100])).toEqual([0, 80]);
  });
});
