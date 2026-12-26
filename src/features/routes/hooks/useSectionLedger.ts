/**
 * A section's ledger: the geometry versions still stored and the version it
 * is pinned to, if any. The section screen read carries both, so this hook
 * reads none of it: a revert or an unpin writes, and the caller re-reads the
 * screen read that holds the result. The changes the section went through are
 * `useSectionHistory`'s, since only the history card lists them.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { engineErrorTag } from '@/shared/native/engineError';
import { sections } from 'veloqrs';
import type { FfiDepartedRide, FfiSectionEventDetails } from 'veloqrs';
import type { RoutePoint } from '@/types';
import { announceDepartedRides } from '@/features/routes/lib/departedRides';
import { inform } from '@/shared/ui/dialog';

/** A ledger row, with the engine's 64-bit ids as numbers. */
export interface SectionHistoryEvent {
  id: number;
  at: string;
  kind: string;
  details?: FfiSectionEventDetails | undefined;
  geometryVersion: number | null;
  /** Quiet redraws a `quiet_redraws` entry folds; 0 on every other row. */
  quietCount?: number;
  /** The oldest and newest row a `quiet_redraws` entry folds; absent on every other row. */
  quietFrom?: string | undefined;
  quietTo?: string | undefined;
}

/** A stored geometry version, version as a number. */
export interface SectionGeometryVersion {
  version: number;
  createdAt: string;
  milestone: boolean;
  pinned: boolean;
  /** The line's length in metres, absent when the engine has none. */
  lengthMetres?: number | undefined;
  /** The kind of ledger row that wrote it, absent when no listed row did. */
  eventKind?: string | undefined;
}

interface SectionLedger {
  versions: SectionGeometryVersion[];
  pinnedVersion: number | null;
  versionPolyline: (version: number) => RoutePoint[];
  /** Resolves true once the version is the section's line, false when it was not written. */
  revert: (version: number) => Promise<boolean>;
  /** True while a revert runs; a second revert is refused until it ends. */
  isReverting: boolean;
  unpin: () => boolean;
}

const EMPTY: Pick<SectionLedger, 'versions' | 'pinnedVersion'> = {
  versions: [],
  pinnedVersion: null,
};

/** The ledger as a screen bundle carries it, with the engine's 64-bit ids raw. */
export interface BundledLedger {
  geometryVersions: readonly {
    version: bigint | number;
    createdAt: string;
    milestone: boolean;
    pinned: boolean;
    lengthMetres?: number | undefined;
    eventKind?: string | undefined;
  }[];
  pinnedVersion?: bigint | number | null | undefined;
}

export function useSectionLedger(
  sectionId: string | undefined,
  bundled?: BundledLedger
): SectionLedger {
  const { t } = useTranslation();
  const [isReverting, setIsReverting] = useState(false);
  const revertInFlight = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const state = useMemo(() => {
    if (!bundled) return EMPTY;

    const versions: SectionGeometryVersion[] = bundled.geometryVersions.map((v) => ({
      version: Number(v.version),
      createdAt: v.createdAt,
      milestone: v.milestone,
      pinned: v.pinned,
      lengthMetres: v.lengthMetres,
      eventKind: v.eventKind,
    }));
    return {
      versions: versions.reverse(),
      pinnedVersion: bundled.pinnedVersion == null ? null : Number(bundled.pinnedVersion),
    };
  }, [bundled]);

  const versionPolyline = useCallback(
    (version: number): RoutePoint[] => {
      if (!sectionId) return [];
      // Read during render to draw the version shown, so a failure draws no
      // line rather than taking the screen down with it.
      try {
        return sections.getSectionGeometryVersionPolyline(sectionId, version);
      } catch (error) {
        // empty-on-error: one version's outline drawn on demand; the ledger rows beside it
        // carry their own failure key, and a missing outline is not read as an empty section.
        console.warn(
          '[SectionLedger] Could not read a stored version:',
          engineErrorTag(error) ?? error
        );
        return [];
      }
    },
    [sectionId]
  );

  // A revert re-matches every ride against the stored line, so it runs as an
  // engine edit off the JS thread. One runs at a time, and a tap while it runs
  // is refused rather than queued.
  const revert = useCallback(
    async (version: number): Promise<boolean> => {
      if (!sectionId || revertInFlight.current) return false;
      revertInFlight.current = true;
      setIsReverting(true);

      let departed: FfiDepartedRide[] | null = null;
      try {
        departed = await sections.runSectionBoundsEdit({ kind: 'revert', sectionId, version });
      } catch {
        departed = null;
      } finally {
        revertInFlight.current = false;
        if (mounted.current) setIsReverting(false);
      }

      if (!departed) {
        inform({
          title: t('sectionHistory.revertFailedTitle'),
          message: t('sectionHistory.revertFailed'),
        });
        return false;
      }
      announceDepartedRides(departed, t);
      return true;
    },
    [sectionId, t]
  );

  const unpin = useCallback((): boolean => {
    if (!sectionId) return false;
    return sections.unpinSection(sectionId);
  }, [sectionId]);

  return { ...state, versionPolyline, revert, isReverting, unpin };
}
