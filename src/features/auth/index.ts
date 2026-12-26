export { useAuthStore } from '@/shared/app/AuthStore';

export { OAUTH } from './constants';

export {
  startOAuthFlow,
  handleOAuthCallback,
  isOAuthConfigured,
  getAppRedirectUri,
  INTERVALS_URLS,
  oauthFailureKey,
  holdInterruptedCallback,
  callbackUrlFromParams,
} from './lib/oauth';

export { launchIdentityAction, completeLaunchIdentity } from './lib/launchIdentity';

export { confirmAccountChange, getLibraryId } from './lib/accountChange';

export { recordGrantedScope, scopeRequest } from './lib/grantedScope';
export type { ScopeNeed } from './lib/scopes';

export type { StartTile } from './components';
export { endSession, SessionEndError, type SessionEndStage } from './lib/signOut';

export { demoEntryAction } from './lib/storedActivityCount';

export {
  useApiKeyLogin,
  useGarminLogin,
  useOAuthLogin,
  useApiKeyPrefill,
  useSessionExpiryNotice,
  useIntervalsKeySwitch,
} from './hooks';

export {
  LanguagePicker,
  OAuthLoginForm,
  StartTiles,
  ApiKeyLoginForm,
  GarminKeySheet,
  GarminSetupHost,
  SessionExpiredNotice,
} from './components';
