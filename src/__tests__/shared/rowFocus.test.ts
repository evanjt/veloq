import { rowPressAction, rowScrollTarget } from '@/shared/app/rowFocus';

describe('rowPressAction', () => {
  const marked = { kind: 'section', id: 'g_harbour' } as const;

  it('focuses a row that is not marked', () => {
    expect(rowPressAction(null, marked)).toBe('focus');
    expect(rowPressAction({ kind: 'section', id: 'g_ridge' }, marked)).toBe('focus');
  });

  it('opens the marked row', () => {
    expect(rowPressAction(marked, { kind: 'section', id: 'g_harbour' })).toBe('open');
  });

  it('treats the same id of another kind as a different row', () => {
    expect(rowPressAction({ kind: 'route', id: 'g_harbour' }, marked)).toBe('focus');
  });

  it('tells two laps of one activity apart by their range', () => {
    const first = { kind: 'effort', id: 'a1', range: { start: 10, end: 40 } } as const;
    const second = { kind: 'effort', id: 'a1', range: { start: 90, end: 120 } } as const;
    expect(rowPressAction(first, first)).toBe('open');
    expect(rowPressAction(first, second)).toBe('focus');
  });

  it('marks a whole effort row held by an effort with no range', () => {
    expect(rowPressAction({ kind: 'effort', id: 'a1' }, { kind: 'effort', id: 'a1' })).toBe('open');
  });
});

describe('rowScrollTarget', () => {
  const rows = [
    { key: 'a1-0', subject: { kind: 'effort', id: 'a1', range: { start: 0, end: 30 } } },
    { key: 'a1-90', subject: { kind: 'effort', id: 'a1', range: { start: 90, end: 120 } } },
    { key: 'a2-5', subject: { kind: 'effort', id: 'a2', range: { start: 5, end: 40 } } },
  ] as const;

  it('names the row the selection marks', () => {
    const selection = { kind: 'effort', id: 'a1', range: { start: 90, end: 120 } } as const;
    expect(rowScrollTarget(selection, rows)).toBe('a1-90');
  });

  it('names the first row of an effort held with no range', () => {
    expect(rowScrollTarget({ kind: 'effort', id: 'a2' }, rows)).toBe('a2-5');
  });

  it('names no row when nothing is held, or the selection marks none', () => {
    expect(rowScrollTarget(null, rows)).toBeNull();
    expect(rowScrollTarget({ kind: 'effort', id: 'a9' }, rows)).toBeNull();
    expect(rowScrollTarget({ kind: 'section', id: 'a1' }, rows)).toBeNull();
    expect(rowScrollTarget({ kind: 'effort', id: 'a1' }, [])).toBeNull();
  });
});
