/**
 * What the signed-in source is and what it can do, read from the auth state
 * the caller already selects. The scheme is the credential owner's fact, kept
 * in the keychain and handed to the engine one way, so the engine has nothing
 * to read it from. The files source is a library filled from activity files
 * alone, with no account, no credential and no connector. This stays a pure
 * function: a store, a hook or a cached copy would give the fact a second reader.
 *
 * `links`, `scheme` and `scoped` are facts of the credential. What the library
 * can do, such as writing a recording back, is asked of the engine.
 */

import { INTERVALS_URLS } from '@/shared/app/constants';

/** The athlete id demo mode signs in as. */
export const DEMO_ATHLETE_ID = 'demo';

export type AuthMethod = 'oauth' | 'apiKey' | 'garmin' | 'demo' | 'files' | null;

interface SourceCapabilities {
  /** Registers a push token. The server proves the athlete with an OAuth token alone. */
  remotePush: boolean;
  /**
   * The device announces a ride that arrives without the athlete's action.
   * True where the library holds a source that delivers rides in the
   * background: an intervals.icu push, or a Garmin pull. It needs no token.
   */
  localNotify: boolean;
  /** The credential carries scopes, so writing needs a write scope it may lack. */
  scoped: boolean;
}

export interface Source {
  id: 'intervals' | 'garmin' | 'demo' | 'files';
  scheme: Exclude<AuthMethod, null>;
  /** The source's own pages, or null when it has none to send an athlete to. */
  links: typeof INTERVALS_URLS | null;
  can: SourceCapabilities;
}

function source(value: Source): Source {
  Object.freeze(value.can);
  return Object.freeze(value);
}

const SOURCES = Object.freeze({
  oauth: source({
    id: 'intervals',
    scheme: 'oauth',
    links: INTERVALS_URLS,
    can: { remotePush: true, localNotify: true, scoped: true },
  }),
  apiKey: source({
    id: 'intervals',
    scheme: 'apiKey',
    links: INTERVALS_URLS,
    can: { remotePush: false, localNotify: false, scoped: false },
  }),
  garmin: source({
    id: 'garmin',
    scheme: 'garmin',
    links: null,
    can: { remotePush: false, localNotify: true, scoped: false },
  }),
  demo: source({
    id: 'demo',
    scheme: 'demo',
    links: null,
    can: { remotePush: false, localNotify: false, scoped: false },
  }),
  files: source({
    id: 'files',
    scheme: 'files',
    links: null,
    can: { remotePush: false, localNotify: false, scoped: false },
  }),
});

/**
 * What each sign-in method is called where the app names it: in the athlete's
 * words, never the protocol's name.
 */
export const SCHEME_LABEL_KEY = Object.freeze({
  oauth: 'settings.authOAuth',
  apiKey: 'settings.authApiKey',
  garmin: 'settings.authGarmin',
  demo: 'settings.authDemo',
  files: 'filesSource.authLabel',
} as const);

interface AuthInputs {
  authMethod: AuthMethod;
  isDemoMode?: boolean;
  athleteId?: string | null;
}

/**
 * The source for an auth state, or null when nobody is signed in. Any sign of
 * demo wins: the method, the flag, or the demo athlete id. A caller passes the
 * values it selects and no more, so each gate answers from what it reads.
 */
export function sourceFor({
  authMethod,
  isDemoMode = false,
  athleteId = null,
}: AuthInputs): Source | null {
  if (authMethod === 'demo' || isDemoMode || athleteId === DEMO_ATHLETE_ID) return SOURCES.demo;
  if (authMethod === 'oauth') return SOURCES.oauth;
  if (authMethod === 'apiKey') return SOURCES.apiKey;
  if (authMethod === 'garmin') return SOURCES.garmin;
  if (authMethod === 'files') return SOURCES.files;
  return null;
}
