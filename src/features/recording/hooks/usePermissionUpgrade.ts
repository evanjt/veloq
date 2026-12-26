import { useState, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { errorMessage } from '@/shared/format/errorMessage';

import { useAuthStore } from '@/shared/app/AuthStore';
import { sourceFor } from '@/shared/app/source';
import {
  startOAuthFlow,
  handleOAuthCallback,
  isOAuthConfigured,
  getAppRedirectUri,
  recordGrantedScope,
  scopeRequest,
  oauthFailureKey,
  type ScopeNeed,
} from '@/features/auth';
import { parseScopes } from '@/features/auth/light';
import { useIsOnline } from '@/shared/app/NetworkContext';
import { clearPermissionBlocked } from '@/features/recording/lib/storage/recordingLibrary';
import { debug } from '@/shared/debug/debug';

const log = debug.create('PermissionUpgrade');

/** How one upgrade ended: `error` is null when it was granted or cancelled. */
interface PermissionUpgradeResult {
  /** Every category asked for came back at the level asked. */
  granted: boolean;
  /** The level each asked category came back at, so one refused leaves the others as granted. */
  levels: Record<string, 'READ' | 'WRITE' | null>;
  error: string | null;
}

interface UsePermissionUpgrade {
  upgradePermissions: () => Promise<PermissionUpgradeResult>;
  isUpgrading: boolean;
  error: string | null;
  /**
   * True when the last attempt could not reach the sign-in service and the
   * session is an intervals.icu account. The upgrade cannot finish then, and a
   * personal API key is checked with intervals.icu directly, without the proxy,
   * so the prompt offers that route. Signing out of a Garmin session would drop
   * the Garmin key, so that session is never offered it.
   */
  offersApiKey: boolean;
}

const ACTIVITY_WRITE: readonly ScopeNeed[] = [{ category: 'ACTIVITY', level: 'WRITE' }];

/** The one page that asks for the categories given, activity writing when none are. */
export function usePermissionUpgrade(
  needs: readonly ScopeNeed[] = ACTIVITY_WRITE
): UsePermissionUpgrade {
  const { t } = useTranslation();
  const [isUpgrading, setIsUpgrading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [offersApiKey, setOffersApiKey] = useState(false);
  const isOnline = useIsOnline();

  const upgradePermissions = useCallback(async (): Promise<PermissionUpgradeResult> => {
    const fail = (
      message: string,
      unreachable = false,
      levels: PermissionUpgradeResult['levels'] = {}
    ): PermissionUpgradeResult => {
      const intervalsAccount =
        sourceFor({ authMethod: useAuthStore.getState().authMethod })?.id === 'intervals';
      setError(message);
      setOffersApiKey(unreachable && intervalsAccount);
      return { granted: false, levels, error: message };
    };

    if (!isOAuthConfigured()) {
      return fail(t('login.oauthNotConfigured', { defaultValue: 'OAuth is not configured' }));
    }

    // The flow registers with the proxy before the browser opens, so offline
    // it can only fail, and what it fails with is the platform's English.
    if (!isOnline) {
      return fail(t('login.oauthUnreachable'), true);
    }

    setIsUpgrading(true);
    setError(null);
    setOffersApiKey(false);

    try {
      const result = await startOAuthFlow(scopeRequest(needs));

      if (result.outcome === 'success') {
        const expectedPrefix = getAppRedirectUri();
        if (!result.url.startsWith(expectedPrefix)) {
          return fail(t('login.oauthInvalidCallback', { defaultValue: 'Invalid OAuth callback' }));
        }

        const tokenResponse = await handleOAuthCallback(result.url);
        const currentAthleteId = useAuthStore.getState().athleteId;
        const consentedAthleteId = String(tokenResponse.athlete_id);
        if (consentedAthleteId !== currentAthleteId) {
          return fail(t('login.permissionUpgradeWrongAccount', { athleteId: consentedAthleteId }));
        }
        await useAuthStore
          .getState()
          .setOAuthCredentials(tokenResponse.access_token, tokenResponse.athlete_id);

        // Trust only the scope the server actually returned - a missing scope
        // string means write was NOT confirmed, regardless of what we asked for.
        recordGrantedScope(tokenResponse.scope);
        const held = parseScopes(tokenResponse.scope ?? '');
        const levels: PermissionUpgradeResult['levels'] = {};
        for (const need of needs) {
          levels[need.category] = held.get(need.category.toUpperCase()) ?? null;
        }
        const granted = needs.every(
          (need) => need.level === 'READ' || levels[need.category] === 'WRITE'
        );

        // Activity writing alone frees the held rides, whatever else was refused.
        if (levels.ACTIVITY === 'WRITE') await clearPermissionBlocked(consentedAthleteId);
        if (!granted) {
          return fail(
            t('recording.writeScopeNotGranted', {
              defaultValue: 'Write permission was not granted',
            }),
            false,
            levels
          );
        }
        log.log('Successfully upgraded to write scope');
        return { granted: true, levels, error: null };
      }

      if (result.outcome === 'failed') {
        return fail(t('login.oauthFailed'));
      }
      // The athlete cancelled, so the API key session stays as it was.
      return { granted: false, levels: {}, error: null };
    } catch (err) {
      log.warn(`Permission upgrade failed: ${errorMessage(err)}`);
      const key = oauthFailureKey(err);
      return fail(t(key), key === 'login.oauthUnreachable');
    } finally {
      setIsUpgrading(false);
    }
  }, [t, isOnline, needs]);

  return { upgradePermissions, isUpgrading, error, offersApiKey };
}
