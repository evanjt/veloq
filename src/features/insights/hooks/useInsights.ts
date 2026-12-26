import { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { runWhenIdle } from '@/shared/async/runWhenIdle';
import { useTranslation } from 'react-i18next';
import { useFocusEffect } from 'expo-router';

import { useEngineSubscription } from '@/shared/native/useEngineSubscription';
import { useStableBy } from '@/shared/app/useStableBy';
import { useMetricSystem } from '@/shared/app/useMetricSystem';
import { useWellness } from '@/features/wellness';

import { useInsightsStore, computeInsightFingerprint, diffInsights } from '../store';
import { computeInsightsFromData, fetchInsightsDataFromEngine } from '../lib/computeInsightsData';
import type { Insight } from '../types';
import type { FfiSourceKind } from 'veloqrs';

/** What `useWellness` hands back, without reaching into another feature for the row type. */
type WellnessArray = ReturnType<typeof useWellness>['data'];
/**
 * How long a recompute waits for further engine announcements before it runs.
 * Long enough to swallow a launch's burst, short enough that a real change
 * reaches the screen while the athlete is still looking at it.
 */
const RECOMPUTE_SETTLE_MS = 400;

/**
 * Compute ranked insights from FFI data.
 *
 * Makes its own deferred `getInsightsData` call. It used to take pre-computed
 * data and a flag to suppress that call, for a caller that handed it
 * `getStartupData`'s bundle; no caller has passed either since that path went,
 * and the one caller left is the Insights tab.
 *
 * Uses computeInsightsFromData() - the shared pure function that can also run
 * in background tasks without React.
 */
/**
 * What makes one wellness array the same data as the last.
 *
 * `useWellness` hands back a new array on every background refetch, which
 * `refetchOnWindowFocus` makes often, and a fresh reference would recompute
 * every insight. Every day's id and figures are the key, not only the latest:
 * a sync can correct an earlier HRV reading, and that must reach the insights
 * too. `undefined` is not an empty library: one is "nothing loaded yet" and the
 * other "nothing recorded".
 */
function wellnessKey(data: WellnessArray): string {
  if (data === undefined) return 'none';
  return data.map((d) => `${d.id}|${d.ctl}|${d.atl}|${d.hrv}`).join(';');
}

export function useInsights(): {
  insights: Insight[];
  /** The pipeline threw, so an empty list is not an empty library */
  failed: boolean;
  /** Reads the insights again after a failure */
  retry: () => void;
  /** Sections holding a record set this week, by sport, counted by the engine */
  recentPrCounts: Record<string, number>;
  hasNewInsights: boolean;
  markAsSeen: () => void;
  /**
   * The newest stored wellness date, set by the engine only when the HRV
   * trend was withheld because the window went stale.
   */
  hrvWithheldSince: string | null;
  /** The recent rides intervals.icu served the figures of, null until the read answers */
  servedRides: number | null;
  /** Nothing is stored and nothing is filling the library */
  libraryEmpty: boolean;
  /** The sources that gave the HRV trend's readings, undefined when the read carried no trend */
  hrvSources: FfiSourceKind[] | undefined;
} {
  const { t } = useTranslation();
  const trigger = useEngineSubscription(['activities', 'sections']);

  // Re-query on screen focus - handles missed notifications during enableFreeze.
  // When the Insights tab is frozen, React state updates from engine notifications
  // are dropped. dirtyRef tracks whether the engine trigger advanced while frozen;
  // useFocusEffect only bumps focusTrigger when there is actually new data.
  const [focusTrigger, setFocusTrigger] = useState(0);
  const dirtyRef = useRef(false);
  const lastSeenTriggerRef = useRef(trigger);
  useEffect(() => {
    if (trigger !== lastSeenTriggerRef.current) {
      dirtyRef.current = true;
      lastSeenTriggerRef.current = trigger;
    }
  }, [trigger]);
  useFocusEffect(
    useCallback(() => {
      if (dirtyRef.current) {
        dirtyRef.current = false;
        setFocusTrigger((ft) => ft + 1);
      }
    }, [])
  );

  const lastSeenFingerprint = useInsightsStore((s) => s.lastSeenFingerprint);
  const setNewInsights = useInsightsStore((s) => s.setNewInsights);
  const markSeenStore = useInsightsStore((s) => s.markSeen);
  const hasNewInsights = useInsightsStore((s) => s.hasNewInsights);

  // Wellness changes recompute the insights (from TanStack Query, not FFI)
  const { data: wellnessData } = useWellness('1m');

  // Only update when the latest CTL/ATL values actually change: the reason is
  // on `wellnessKey`.
  const stableWellness = useStableBy(wellnessData, wellnessKey(wellnessData));
  const isMetric = useMetricSystem();

  // Deferred insights computation - starts empty, populates after interactions
  const [insights, setInsights] = useState<Insight[]>([]);
  const [failed, setFailed] = useState(false);
  const [retryTrigger, setRetryTrigger] = useState(0);
  const retry = useCallback(() => setRetryTrigger((n) => n + 1), []);
  const [recentPrCounts, setRecentPrCounts] = useState<Record<string, number>>({});
  const [hrvWithheldSince, setHrvWithheldSince] = useState<string | null>(null);
  const [servedRides, setServedRides] = useState<number | null>(null);
  const [libraryEmpty, setLibraryEmpty] = useState(false);
  const [hrvSources, setHrvSources] = useState<FfiSourceKind[] | undefined>(undefined);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // The first read is the visit's own and runs as soon as the thread is idle.
  // Later ones wait for the announcements to stop: the engine raises
  // `activities` and `sections` several times while a launch settles, and each
  // read is about 70 ms under the engine lock on the thread drawing the tab.
  const hasComputedRef = useRef(false);

  useEffect(() => {
    let cancelRun: (() => void) | null = null;
    const compute = () => {
      cancelRun = runWhenIdle(() => {
        if (!isMountedRef.current) return;

        let fetched: ReturnType<typeof fetchInsightsDataFromEngine>;
        try {
          fetched = fetchInsightsDataFromEngine();
        } catch (e) {
          console.error('[insights] engine read failed', e);
          if (isMountedRef.current) setFailed(true);
          return;
        }
        const data = fetched?.insightsData ?? null;

        if (!data || !isMountedRef.current) return;

        // Delegate to the shared pure function
        const result = computeInsightsFromData(
          data,
          t as (key: string, params?: Record<string, string | number>) => string,
          isMetric
        );

        if (isMountedRef.current) {
          hasComputedRef.current = true;
          setInsights(result.insights);
          setFailed(result.failed);
          setRecentPrCounts(
            Object.fromEntries((data.recentPrCounts ?? []).map((c) => [c.sportType, c.count]))
          );
          setHrvWithheldSince(data.hrvWithheldSince ?? null);
          setHrvSources(data.hrvTrend?.sources);
          setServedRides(data.servedRides);
          setLibraryEmpty(data.libraryEmpty);
        }
      });
    };

    if (!hasComputedRef.current) {
      compute();
      return () => cancelRun?.();
    }
    const settle = setTimeout(compute, RECOMPUTE_SETTLE_MS);
    return () => {
      clearTimeout(settle);
      cancelRun?.();
    };
  }, [trigger, focusTrigger, retryTrigger, stableWellness, t, isMetric]);

  // The fingerprint and the diff are computed once and both the annotated list
  // and the flag below read them. They were written to a ref inside this memo,
  // which a discarded render also writes, so the effect could read a fingerprint
  // the committed tree never had. `insights` is replaced only by the settled
  // recompute above, so its reference is already the one to read; keying it on
  // the ids kept a card's old figures and units on screen.
  const annotated = useMemo(() => {
    if (insights.length === 0) {
      return { insights, fingerprint: '', changed: new Set<string>() };
    }
    const fingerprint = computeInsightFingerprint(insights);
    const changed =
      fingerprint === lastSeenFingerprint
        ? new Set<string>()
        : diffInsights(insights, lastSeenFingerprint);
    // The fingerprint alone says what the athlete has not yet seen. A generator's
    // own flag outlives the visit that marked it seen, so a card in the seen
    // fingerprint is never new, whatever the generator says.
    const annotatedList = insights.map((i) => {
      const isNew = changed.has(i.id);
      return i.isNew === isNew ? i : { ...i, isNew };
    });
    return { insights: annotatedList, fingerprint, changed };
  }, [insights, lastSeenFingerprint]);

  const annotatedInsights = annotated.insights;

  // Update hasNewInsights flag - reuse fingerprint/diff from above
  useEffect(() => {
    const { fingerprint, changed } = annotated;
    if (annotated.insights.length === 0 || fingerprint === lastSeenFingerprint) {
      setNewInsights(false);
    } else {
      setNewInsights(changed.size > 0);
    }
  }, [annotated, lastSeenFingerprint, setNewInsights]);

  // The list the tab shows, read by markAsSeen through a ref. markAsSeen keeps
  // one identity while the list changes, so a focus effect keyed on it runs once
  // per visit rather than on every recompute while the tab is still focused.
  const shownRef = useRef(annotatedInsights);
  useEffect(() => {
    shownRef.current = annotatedInsights;
  }, [annotatedInsights]);

  // Stores the fingerprint of the list the tab shows. Nothing is stored before
  // the first compute: an empty list then is not an empty library, and its
  // fingerprint would replace the one the athlete last saw.
  const markAsSeen = useCallback(() => {
    if (!hasComputedRef.current) return;
    markSeenStore(shownRef.current);
  }, [markSeenStore]);

  return {
    insights: annotatedInsights,
    failed,
    retry,
    recentPrCounts,
    hasNewInsights,
    markAsSeen,
    hrvWithheldSince,
    servedRides,
    libraryEmpty,
    hrvSources,
  };
}
