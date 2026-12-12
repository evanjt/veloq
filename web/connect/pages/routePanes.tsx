// What the routes and sections panes share: one read of the query layer as a pane holds it, the
// text a failed read shows in place and the facts list.

import { Fragment } from 'react';
import { useTranslation } from 'react-i18next';

import type { ReadError } from '../query';
import type { Methods } from '../schema';
import { ReadNotice } from '../shell/StatePanes';
import { ErrorState } from '../ui';
import { useRead as useQueryRead } from '../useRead';

/** One read of the query layer, as the panes hold it: the value, or why there is none. */
export function useRouteRead<T>(
  method: keyof Methods,
  params: object | null
): { value: T | null; failed: boolean; error: ReadError | null; retry: () => void } {
  const read = useQueryRead(method, params as never);
  return {
    value: (read.data as T | undefined) ?? null,
    failed: read.error !== null && read.data === undefined,
    error: read.error,
    retry: read.retry,
  };
}

/** What a failed read shows in place: the update notice for a phone without the method, else the failure. */
export function Refused({
  error,
  title,
  onRetry,
}: {
  error: ReadError;
  title: string;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  if (error.kind === 'unsupported')
    return <ReadNotice error={error} subject={title} onRetry={onRetry} />;
  return (
    <ErrorState
      role="status"
      title={title}
      retryLabel={t('connectPage.read.retry')}
      onRetry={onRetry}
    />
  );
}

export function Facts({ facts }: { facts: [string, string | null][] }) {
  return (
    <dl className="facts">
      {facts
        .filter(([, value]) => value)
        .map(([label, value]) => (
          <Fragment key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </Fragment>
        ))}
    </dl>
  );
}
