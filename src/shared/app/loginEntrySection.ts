/**
 * The sign-in section an athlete asked for before reaching the sign-in screen.
 *
 * A row that sends the athlete to sign in with a particular account names it
 * here, and the screen opens that section once instead of leaving them to find
 * it among the others.
 */

type LoginEntrySection = 'garmin' | 'apiKey';

let pending: LoginEntrySection | null = null;

export function setLoginEntrySection(section: LoginEntrySection | null): void {
  pending = section;
}

/** The section, once. A second call finds none. */
export function takeLoginEntrySection(): LoginEntrySection | null {
  const section = pending;
  pending = null;
  return section;
}
