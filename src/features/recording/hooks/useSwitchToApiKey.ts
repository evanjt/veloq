import type React from 'react';

import { useIntervalsKeySwitch } from '@/features/auth';
import { useUploadPermissionStore } from '@/features/recording/stores/UploadPermissionStore';

interface UseSwitchToApiKey {
  /** Opens the checked API key sheet. The session stays until a key is accepted. */
  switchToApiKey: () => void;
  /** The key sheet, for the prompt to render. */
  keySheet: React.ReactElement;
}

/**
 * The API key route for a prompt whose sign-in service cannot be reached. It
 * opens the same checked sheet as the Sources screen, so a refused key leaves
 * the athlete signed in, and an accepted one clears the upload permission
 * prompt the old token raised.
 */
export function useSwitchToApiKey(): UseSwitchToApiKey {
  return useIntervalsKeySwitch(() => useUploadPermissionStore.getState().reset());
}
