// The three non-data states a page shows: nothing to show, loading, and failed.
// Each says what it is in words; the error is an alert, or a status inside a panel, with an optional retry.

import { Skeleton as KitSkeleton } from '@mantine/core';
import type { ReactNode } from 'react';

import { ToneMark } from './Alert';
import { Button } from './Button';

export function EmptyState(props: { title: string; detail?: string; action?: ReactNode }) {
  return (
    <div data-kit="state" role="status">
      <strong>{props.title}</strong>
      {props.detail ? <p>{props.detail}</p> : null}
      {props.action}
    </div>
  );
}

/** What the placeholder stands in for: bare lines, table rows, a card grid or one chart. */
export type SkeletonShape = 'text' | 'rows' | 'cards' | 'chart';

const ROW_CELLS = 4;
const CARD_COUNT = 4;

export function Skeleton(props: {
  lines?: number;
  fill?: boolean;
  /** Takes the height a long scrolling table fills, so the rows that replace it do not push the page. */
  tall?: boolean;
  shape?: SkeletonShape | undefined;
  label: string;
}) {
  const shape = props.shape ?? 'text';
  const count = props.lines ?? (shape === 'cards' ? CARD_COUNT : 3);
  return (
    <div
      data-kit="skeleton"
      data-shape={shape}
      data-fill={props.fill || undefined}
      data-tall={props.tall || undefined}
      role="status"
      aria-busy="true"
      aria-label={props.label}
    >
      {shape === 'chart' ? (
        <div data-skeleton-part="chart" aria-hidden="true">
          <KitSkeleton height="100%" />
        </div>
      ) : (
        Array.from({ length: count }, (_, index) =>
          shape === 'rows' ? (
            <div key={index} data-skeleton-part="row" aria-hidden="true">
              {Array.from({ length: ROW_CELLS }, (__, cell) => (
                <KitSkeleton key={cell} height="1em" />
              ))}
            </div>
          ) : shape === 'cards' ? (
            <div key={index} data-skeleton-part="card" aria-hidden="true">
              <KitSkeleton height="100%" />
            </div>
          ) : (
            <KitSkeleton key={index} height={props.fill ? '100%' : '1em'} aria-hidden="true" />
          )
        )
      )}
    </div>
  );
}

export function ErrorState(props: {
  title: string;
  detail?: string;
  retryLabel?: string;
  onRetry?: () => void;
  /** `status` for a failure inside a panel; only a page-level failure is an `alert`. */
  role?: 'alert' | 'status';
}) {
  return (
    <div data-kit="state" data-tone="error" role={props.role ?? 'alert'}>
      <strong>
        <ToneMark tone="error" /> {props.title}
      </strong>
      {props.detail ? <p>{props.detail}</p> : null}
      {props.onRetry && props.retryLabel ? (
        <Button variant="secondary" onClick={props.onRetry}>
          {props.retryLabel}
        </Button>
      ) : null}
    </div>
  );
}
