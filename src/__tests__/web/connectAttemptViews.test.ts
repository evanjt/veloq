import { binText, viewOf, viewsOf, VIEWS } from '../../../web/connect/views';
import type { Route } from '../../../web/connect/router';

describe('attempt chart views', () => {
  it('writes a spread bin as a clock range with its count', () => {
    expect(binText(1200, 1212, 3)).toBe('20:00–20:12: 3');
    expect(binText(3600, 3690, 1)).toBe('1:00:00–1:01:30: 1');
  });

  it('offers the overlay only where the phone lists its read', () => {
    expect(viewsOf(true)).toEqual(VIEWS);
    expect(viewsOf(false)).toEqual(['time', 'spread', 'delta']);
  });

  it('names the view the address asks for, over time otherwise', () => {
    const at = (view?: string): Route =>
      ({ screen: 'routes', id: 'r1', query: view ? [['view', view]] : [] }) as Route;
    expect(viewOf(at('spread'), VIEWS)).toBe('spread');
    expect(viewOf(at('overlay'), viewsOf(false))).toBe('time');
    expect(viewOf(at(), VIEWS)).toBe('time');
  });
});
