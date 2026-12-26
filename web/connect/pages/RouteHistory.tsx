// A route's history as the phone words it, newest first, a page at a time: the next page is read
// when the athlete asks for older changes. The history outlives the route, so it reads for a route
// that has merged away too.

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { routeChangeCopy } from '@/features/routes/lib/routeChangeCopy';
import { dayTextOf } from '../format';
import { Reading } from '../shell/StatePanes';
import { useRead } from '../useRead';
import { Button, EmptyState } from '../ui';

/** One page of events, and the page after it once the athlete asks for it. */
function HistoryPage({ id, before, first }: { id: string; before: number | null; first: boolean }) {
  const { t } = useTranslation();
  const [older, setOlder] = useState(false);
  const read = useRead('route.history', before === null ? { id } : { id, before });
  return (
    <Reading read={read} subject="connectPage.read.subject.routes">
      {(page) => (
        <>
          {first && page.events.length === 0 ? (
            <EmptyState title={t('sectionHistory.empty')} />
          ) : (
            <ol className="history" data-testid="route-history">
              {page.events.map((event) => {
                const copy = routeChangeCopy(t, event);
                return (
                  <li key={event.id} data-quiet={copy.muted || undefined}>
                    <time dateTime={event.at}>{dayTextOf(event.at)}</time> {copy.headline}
                  </li>
                );
              })}
            </ol>
          )}
          {page.nextBefore === null ? null : older ? (
            <HistoryPage id={id} before={page.nextBefore} first={false} />
          ) : (
            <Button size="sm" onClick={() => setOlder(true)}>
              {t('routeHistory.older')}
            </Button>
          )}
        </>
      )}
    </Reading>
  );
}

export function RouteHistory({ id }: { id: string }) {
  const { t } = useTranslation();
  return (
    <section className="section-view" aria-label={t('connectPage.routes.history')}>
      <h3 className="panel-title">{t('connectPage.routes.history')}</h3>
      <HistoryPage id={id} before={null} first />
    </section>
  );
}
