/** What an OAuth scope grants over one category: read, or write, which implies read. */
type ScopeLevel = 'READ' | 'WRITE';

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

/** One category at one level, as a caller needing it names it. */
export interface ScopeNeed {
  category: string;
  level: ScopeLevel;
}

/** What a stored permission record holds: the grant, and the 0.4.1 yes it began as. */
interface HeldRecord {
  grantedScopes: string | null;
  hasWritePermission: boolean | null;
}

/** Categories Veloq never asks for, whatever a caller names. */
const NEVER_ASKED = new Set(['LIBRARY', 'CHATS']);

/** The scopes sign-in asks for, in the order it asks. */
const SIGN_IN = ['ACTIVITY:READ', 'WELLNESS:READ', 'CALENDAR:READ', 'SETTINGS:READ'];

/**
 * The scope string a stored record holds. A record from an older install has no
 * list: it holds the sign-in list, plus activity writing when its yes is set.
 */
export function heldScopeString(held: HeldRecord): string {
  if (held.grantedScopes !== null) return held.grantedScopes;
  return SIGN_IN.map((scope) =>
    held.hasWritePermission === true && scope === 'ACTIVITY:READ' ? 'ACTIVITY:WRITE' : scope
  ).join(',');
}

/** The one reader of the level held for a category: null when it is not held at all. */
export function heldLevel(held: HeldRecord, category: string): ScopeLevel | null {
  return parseScopes(heldScopeString(held)).get(category.toUpperCase()) ?? null;
}

/**
 * The scopes one authorisation page asks for: the sign-in list, what is held
 * and the categories needed, each category once at the highest level any of
 * them names. Nothing asks for less than is held.
 */
export function signInScopeRequest(held: string, needs: readonly ScopeNeed[]): string[] {
  const wanted = new Map<string, ScopeLevel>();
  const raise = (category: string, level: ScopeLevel) => {
    if (NEVER_ASKED.has(category)) return;
    if (level === 'WRITE' || !wanted.has(category)) wanted.set(category, level);
  };
  for (const scope of SIGN_IN) raise(scope.split(':')[0] ?? scope, 'READ');
  for (const [category, level] of parseScopes(held)) raise(category, level);
  for (const need of needs) raise(need.category.toUpperCase(), need.level);
  return [...wanted].map(([category, level]) => `${category}:${level}`);
}

/** A scope string with one category lowered to read, the others as they were. */
export function lowerToRead(scope: string, category: string): string {
  const lowered = new Map(parseScopes(scope));
  const key = category.toUpperCase();
  if (lowered.has(key)) lowered.set(key, 'READ');
  return [...lowered].map(([name, level]) => `${name}:${level}`).join(',');
}
