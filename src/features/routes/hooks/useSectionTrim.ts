/**
 * Hook for editing section bounds via a range slider.
 *
 * One mode: the slider ranges over the representative activity's whole GPS track
 * with the stored bounds marked in it, and one save sends indices into that
 * track. A section whose track is unavailable falls back to trimming the stored
 * line, with a notice.
 */

import { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useBackDismiss } from '@/shared/app/useBackDismiss';
import { engineErrorKey, engineErrorTag } from '@/shared/native/engineError';
import { decodeCoords, sections } from 'veloqrs';
import { queryKeys } from '@/shared/query/queryKeys';
import { polylineDistance } from '@/shared/geo/distance';
import type { FfiDepartedRide, SectionBoundsEdit } from 'veloqrs';
import type { FrequentSection, RoutePoint } from '@/types';
import { announceDepartedRides } from '../lib/departedRides';
import { confirmAction, inform } from '@/shared/ui/dialog';
import { keepsEnoughPoints } from '@/shared/math/trimRange';
import { shortCoordsFromNative } from '@/shared/ffi/shortPoints';

/** What the slider ranges over while the tool is open. */
interface EditSpan {
  /** The representative activity the track was read from, which a save names. */
  activityId: string;
  points: RoutePoint[];
  /** Stored bounds within `points`; absent when the span is the stored line itself. */
  storedStart: number | undefined;
  storedEnd: number | undefined;
  /** Whether `points` is the representative activity's track rather than the stored line. */
  isTrack: boolean;
  /** The version of the stored line the span was read from, when the span is that line. */
  lineVersion: number | undefined;
}

interface UseSectionTrimResult {
  /** Whether the trim overlay is visible */
  isTrimming: boolean;
  /** Current start index (in the effective polyline) */
  trimStart: number;
  /** Current end index (in the effective polyline) */
  trimEnd: number;
  /** Whether a save is in progress */
  isSaving: boolean;
  /** Distance of the trimmed/expanded portion in meters */
  trimmedDistance: number;
  /** Whether the section can be reset to original bounds */
  canReset: boolean;
  /** Total number of points in the effective slider range */
  effectivePointCount: number;
  /** The stored start within the slider's range, for the boundary markers */
  storedStartIndex: number | undefined;
  /** The stored end within the slider's range, for the boundary markers */
  storedEndIndex: number | undefined;
  /** The whole track the slider ranges over, for the map (null on the stored line) */
  trackPoints: RoutePoint[] | null;
  /** Enter trimming mode */
  startTrim: () => void;
  /** Cancel trimming without saving */
  cancelTrim: () => void;
  /** Save the current trim/expand and re-match activities */
  confirmTrim: () => void;
  /** Reset to original (pre-trim) bounds */
  resetBounds: () => void;
  /** Update the trim start index */
  setTrimStart: (index: number) => void;
  /** Update the trim end index */
  setTrimEnd: (index: number) => void;
}

/**
 * Whether the section can be reset comes from `getSectionDetailData`, which the
 * screen reads before it mounts this hook.
 */
export function useSectionTrim(
  section: FrequentSection | null,
  onRefresh: () => void,
  hasOriginalBoundsFromBundle: boolean
): UseSectionTrimResult {
  const { t } = useTranslation();
  const queryClient = useQueryClient();

  const [isTrimming, setIsTrimming] = useState(false);
  const [trimStart, setTrimStart] = useState(0);
  const [trimEnd, setTrimEnd] = useState(0);
  const [isSaving, setIsSaving] = useState(false);
  const [span, setSpan] = useState<EditSpan | null>(null);
  const editInFlight = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // The effective polyline point count for the slider
  const effectivePointCount = useMemo(() => {
    if (span) return span.points.length;
    return section?.polyline?.length ?? 0;
  }, [span, section?.polyline?.length]);

  // Memoized trimmed/expanded distance (pure TS, no FFI)
  const trimmedDistance = useMemo(() => {
    if (!isTrimming) return section?.distanceMeters ?? 0;

    const points = span?.points ?? section?.polyline;
    if (!points) return 0;
    const sliced = points.slice(trimStart, trimEnd + 1);
    if (sliced.length < 2) return 0;
    return polylineDistance(sliced);
  }, [section, isTrimming, span, trimStart, trimEnd]);

  const canReset = hasOriginalBoundsFromBundle;

  const startTrim = useCallback(() => {
    if (!section?.polyline) return;
    const fallBack = () => {
      // A read that fails leaves no version, so the engine has nothing to compare and the cut is
      // sent as before rather than refused for good.
      let lineVersion: number | undefined;
      try {
        lineVersion = section.id ? sections.getLineVersion(section.id) : undefined;
      } catch {
        lineVersion = undefined;
      }
      setSpan({
        activityId: '',
        points: section.polyline,
        storedStart: undefined,
        storedEnd: undefined,
        isTrack: false,
        lineVersion,
      });
      setTrimStart(0);
      setTrimEnd(section.polyline.length - 1);
      setIsTrimming(true);
    };

    // The representative activity's whole track, read once.
    try {
      const result = section.id ? sections.getSectionExtensionTrack(section.id) : null;
      const track: RoutePoint[] = result
        ? shortCoordsFromNative(decodeCoords(result.encodedTrack))
        : [];
      if (!result || track.length < 2) {
        inform({
          title: t('sections.trimFailedTitle'),
          message: t('sections.expandUnavailable', 'No activity track available for expansion'),
        });
        fallBack();
        return;
      }
      // Both handles start on the stored bounds and can reach either end of the track.
      const storedStart = result.sectionStartIdx;
      const storedEnd = result.sectionEndIdx;
      setSpan({
        activityId: result.activityId,
        points: track,
        storedStart,
        storedEnd,
        isTrack: true,
        lineVersion: undefined,
      });
      setTrimStart(storedStart);
      setTrimEnd(storedEnd);
      setIsTrimming(true);
    } catch (error) {
      // A failed read is not a missing track, so the engine's failure is named.
      inform({
        title: t('sections.trimFailedTitle'),
        message: engineErrorTag(error)
          ? t(engineErrorKey(error, 'engine.failure.database'))
          : t('sections.expandUnavailable', 'No activity track available for expansion'),
      });
      fallBack();
    }
  }, [section, t]);

  const cancelTrim = useCallback(() => {
    setIsTrimming(false);
    setSpan(null);
  }, []);
  // Back is Cancel, and like Cancel it does nothing while a save is in flight.
  useBackDismiss(isTrimming, () => {
    if (!editInFlight.current) cancelTrim();
  });

  const runBoundsEdit = useCallback(
    async (edit: SectionBoundsEdit) => {
      if (editInFlight.current) return;
      editInFlight.current = true;
      setIsSaving(true);

      let departed: FfiDepartedRide[] | null = null;
      try {
        departed = (await sections.runSectionBoundsEdit(edit)) ?? null;
      } catch {
        departed = null;
      } finally {
        editInFlight.current = false;
        if (mounted.current) setIsSaving(false);
      }

      if (!departed) {
        inform({
          title: t('sections.trimFailedTitle'),
          message: t('sections.trimFailed', 'Failed to trim section bounds'),
        });
        return;
      }

      queryClient.invalidateQueries({ queryKey: queryKeys.sections.all });
      if (mounted.current) {
        setIsTrimming(false);
        setSpan(null);
        onRefresh();
      }
      announceDepartedRides(departed, t);
    },
    [queryClient, onRefresh, t]
  );

  const confirmTrim = useCallback(async () => {
    if (!section?.id || editInFlight.current) return;

    // The overlay disables Save below the minimum, so this only catches a stale press.
    if (!keepsEnoughPoints(trimStart, trimEnd)) {
      inform({
        title: t('sections.trimFailedTitle'),
        message: t('sections.trimTooShort', 'Section must have at least 5 points'),
      });
      return;
    }

    let edit: SectionBoundsEdit;

    if (span?.isTrack) {
      // The span is the representative track, so a shrink and a grow alike
      // address that track. The stored line can be a consensus line matched to
      // the track over a different span, so track offsets are never indices
      // into it. The span names the activity the track was read from, since a
      // detection can give the section another representative while the edit is open.
      edit = {
        kind: 'expand',
        sectionId: section.id,
        activityId: span.activityId,
        startIndex: trimStart,
        endIndex: trimEnd,
      };
    } else {
      // The indices address the stored line as read when the edit opened. A detection can
      // replace that line since, so the edit is refused when the line's version has moved on.
      if (
        span?.lineVersion !== undefined &&
        sections.getLineVersion(section.id) !== span.lineVersion
      ) {
        inform({
          title: t('sections.trimFailedTitle'),
          message: t('sections.trimLineChanged'),
        });
        cancelTrim();
        onRefresh();
        return;
      }
      edit = {
        kind: 'trim',
        sectionId: section.id,
        startIndex: trimStart,
        endIndex: trimEnd,
        ...(span?.lineVersion === undefined ? {} : { lineVersion: span.lineVersion }),
      };
    }

    await runBoundsEdit(edit);
  }, [section, trimStart, trimEnd, span, runBoundsEdit, cancelTrim, onRefresh, t]);

  const resetBounds = useCallback(() => {
    if (!section?.id || editInFlight.current) return;

    confirmAction({
      title: t('sections.resetBounds'),
      message: t('sections.resetBoundsConfirm'),
      confirmLabel: t('common.reset'),
      cancelLabel: t('common.cancel'),
      onConfirm: async () => {
        await runBoundsEdit({ kind: 'reset', sectionId: section.id });
      },
    });
  }, [section, runBoundsEdit, t]);

  return {
    isTrimming,
    trimStart,
    trimEnd,
    isSaving,
    trimmedDistance,
    canReset,
    effectivePointCount,
    storedStartIndex: span?.storedStart,
    storedEndIndex: span?.storedEnd,
    trackPoints: span?.isTrack ? span.points : null,
    startTrim,
    cancelTrim,
    confirmTrim,
    resetBounds,
    setTrimStart,
    setTrimEnd,
  };
}
