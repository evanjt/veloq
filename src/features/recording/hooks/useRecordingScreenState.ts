import { useCallback, useState } from 'react';

import type { SplitBanner, StatusAction } from '../lib/statusSlot';

interface GpsWarning {
  text: string;
  /** A refused permission, which only the settings page can clear. */
  opensSettings: boolean;
  /** The line under the text, saying what the athlete can do about it. */
  detail: string | null;
  /** What the athlete can take from the line, which stays in place until they do or close it. */
  actions: readonly StatusAction[];
}

export interface GpsWarningOptions {
  opensSettings?: boolean;
  detail?: string;
  actions?: readonly StatusAction[];
}

export type SetGpsWarning = (warning: string | null, options?: GpsWarningOptions) => void;

const NO_ACTIONS: readonly StatusAction[] = [];

export function useRecordingScreenState() {
  const [gpsWarning, setWarning] = useState<GpsWarning | null>(null);
  const [splitBanner, setSplitBanner] = useState<SplitBanner | null>(null);

  const setGpsWarning = useCallback<SetGpsWarning>((warning, options) => {
    setWarning(
      warning === null
        ? null
        : {
            text: warning,
            opensSettings: options?.opensSettings ?? false,
            detail: options?.detail ?? null,
            actions: options?.actions ?? NO_ACTIONS,
          }
    );
  }, []);

  return {
    gpsWarning: gpsWarning?.text ?? null,
    gpsWarningOpensSettings: gpsWarning?.opensSettings ?? false,
    gpsWarningDetail: gpsWarning?.detail ?? null,
    gpsWarningActions: gpsWarning?.actions ?? NO_ACTIONS,
    setGpsWarning,
    splitBanner,
    setSplitBanner,
  };
}
