/** What an OAuth scope grants over one category: read, or write, which implies read. */
export type ScopeLevel = 'READ' | 'WRITE';

/**
 * The one reader of an OAuth scope string such as
 * `ACTIVITY:WRITE,WELLNESS:READ`. Entries are comma separated and compared
 * without regard to case; a category granted both levels reads as WRITE.
 */
export function parseScopes(scope: string): Map<string, ScopeLevel> {
  const granted = new Map<string, ScopeLevel>();
  for (const entry of scope.split(',')) {
    const [category, permission] = entry.trim().toUpperCase().split(':');
    if (!category || (permission !== 'READ' && permission !== 'WRITE')) continue;
    if (permission === 'WRITE' || !granted.has(category)) granted.set(category, permission);
  }
  return granted;
}

/** Whether a scope string grants ACTIVITY:WRITE. */
export function scopeIncludesWrite(scope: string): boolean {
  return parseScopes(scope).get('ACTIVITY') === 'WRITE';
}
