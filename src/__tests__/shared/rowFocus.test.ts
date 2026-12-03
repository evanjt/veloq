import { rowPressAction } from '@/shared/app/rowFocus';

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
});
