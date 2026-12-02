import { useEffect, useRef } from 'react';

import { parse, type Route } from './router';

/**
 * Asks before the address leaves what is being edited while it holds changes: the browser asks on
 * a reload or close, and a hash change that `leaves` judges to be elsewhere is undone unless
 * confirmed.
 */
export function useLeaveGuard(
  route: Route,
  changed: boolean,
  message: string,
  leaves: (from: Route, to: Route) => boolean
) {
  const held = useRef({ route, changed, message, leaves });
  useEffect(() => {
    held.current = { route, changed, message, leaves };
  });
  useEffect(() => {
    if (typeof location === 'undefined') return () => undefined;
    let hash = location.hash;
    const onHash = () => {
      const now = location.hash;
      const { route: here, changed: dirty, message: ask, leaves: moves } = held.current;
      if (dirty && now !== hash && moves(here, parse(now)) && !window.confirm(ask)) {
        history.replaceState(null, '', `${location.pathname}${location.search}${hash}`);
        window.dispatchEvent(new HashChangeEvent('hashchange'));
        return;
      }
      hash = now;
    };
    const onUnload = (event: BeforeUnloadEvent) => {
      if (held.current.changed) event.preventDefault();
    };
    window.addEventListener('hashchange', onHash);
    window.addEventListener('beforeunload', onUnload);
    return () => {
      window.removeEventListener('hashchange', onHash);
      window.removeEventListener('beforeunload', onUnload);
    };
  }, []);
}
