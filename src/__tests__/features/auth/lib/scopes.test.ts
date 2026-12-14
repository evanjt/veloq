import { parseScopes, scopeIncludesWrite } from '@/features/auth/lib/scopes';

describe('parseScopes', () => {
  it('reads each category with its level', () => {
    expect([...parseScopes('activity:write,WELLNESS:READ')]).toEqual([
      ['ACTIVITY', 'WRITE'],
      ['WELLNESS', 'READ'],
    ]);
  });

  it('keeps WRITE when a category is granted both levels, in either order', () => {
    expect(parseScopes('ACTIVITY:WRITE,ACTIVITY:READ').get('ACTIVITY')).toBe('WRITE');
    expect(parseScopes('ACTIVITY:READ,ACTIVITY:WRITE').get('ACTIVITY')).toBe('WRITE');
  });

  it('skips entries without a category or a known level', () => {
    expect(parseScopes('').size).toBe(0);
    expect(parseScopes('ACTIVITY,:READ,CALENDAR:ADMIN').size).toBe(0);
  });
});

describe('scopeIncludesWrite', () => {
  it('is true for ACTIVITY:WRITE in any case or position', () => {
    expect(scopeIncludesWrite('WELLNESS:READ, activity:write')).toBe(true);
  });

  it('is false for read-only activity or write on another category', () => {
    expect(scopeIncludesWrite('ACTIVITY:READ,WELLNESS:WRITE')).toBe(false);
    expect(scopeIncludesWrite('')).toBe(false);
  });
});
