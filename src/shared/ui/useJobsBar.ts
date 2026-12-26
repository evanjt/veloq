/**
 * The open state of the jobs bar: one owner for whether it is out, read by the
 * mark that swaps its glyph for a close cross and by the bar that draws.
 */

import { useCallback, useEffect, useState } from 'react';

import {
  closeJobsBar,
  jobsBarNextChange,
  jobsBarPhase,
  openJobsBar,
  type JobsBarPhase,
  type JobsBarRun,
} from './jobsBarPhase';
import { useReduceMotion } from './reduceMotion';

export interface JobsBarState {
  phase: JobsBarPhase;
  /** Whether the bar is out, growing or open, and so the mark shows a close cross. */
  out: boolean;
  /** Opens a closed bar, closes an open one. */
  toggle: () => void;
  close: () => void;
}

export function useJobsBar(): JobsBarState {
  const reduceMotion = useReduceMotion();
  const [run, setRun] = useState<JobsBarRun | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const phase: JobsBarPhase = run === null ? 'closed' : jobsBarPhase(run, now, reduceMotion);

  useEffect(() => {
    if (run === null) return undefined;
    const current = Date.now();
    // The clock may pass a change before this runs, and then no timer would follow, so the
    // clock is read again at once, after this effect.
    if (jobsBarPhase(run, now, reduceMotion) !== jobsBarPhase(run, current, reduceMotion)) {
      let live = true;
      void Promise.resolve().then(() => {
        if (live) setNow(Date.now());
      });
      return () => {
        live = false;
      };
    }
    const at = jobsBarNextChange(run, current, reduceMotion);
    if (at === null) return undefined;
    const timer = setTimeout(() => setNow(Date.now()), Math.max(at - Date.now(), 0));
    return () => clearTimeout(timer);
  }, [run, now, reduceMotion]);

  const out = phase === 'opening' || phase === 'open';
  const close = useCallback(() => {
    const at = Date.now();
    setNow(at);
    setRun((current) => (current === null ? null : closeJobsBar(current, at)));
  }, []);
  const toggle = useCallback(() => {
    const at = Date.now();
    setNow(at);
    setRun((current) => {
      if (current === null) return openJobsBar(at);
      const open = jobsBarPhase(current, at, reduceMotion);
      return open === 'opening' || open === 'open' ? closeJobsBar(current, at) : openJobsBar(at);
    });
  }, [reduceMotion]);

  return { phase, out, toggle, close };
}
