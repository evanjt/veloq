import React, { useCallback, useState } from 'react';

import { ApiKeySheet } from '../components/ApiKeySheet';

interface UseIntervalsKeySwitch {
  /**
   * Opens the intervals.icu API key form for every session. The key is checked
   * before anything changes, so a refused key leaves the session as it was.
   */
  switchToApiKey: () => void;
  /** The key sheet, for the caller to render. */
  keySheet: React.ReactElement;
}

/**
 * The one route to the API key form: the Sources screen, the add sheet and
 * every recording, activity and Garmin prompt.
 * `onReplaced` runs after an accepted key, for a caller with state the new token settles.
 * Every session opens the form in a sheet and keeps what it holds until a key
 * passes the check, so a key that fails leaves the athlete signed in, and a
 * Garmin or files library stays on the phone with its key.
 */
export function useIntervalsKeySwitch(onReplaced?: () => void): UseIntervalsKeySwitch {
  const [sheetOpen, setSheetOpen] = useState(false);
  const closeSheet = useCallback(() => setSheetOpen(false), []);
  const switchToApiKey = useCallback(() => setSheetOpen(true), []);
  const keySheet = (
    <ApiKeySheet visible={sheetOpen} onDismiss={closeSheet} onReplaced={onReplaced} />
  );

  return { switchToApiKey, keySheet };
}
