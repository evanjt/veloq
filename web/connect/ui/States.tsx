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

export function Skeleton(props: { lines?: number; fill?: boolean; label: string }) {
  return (
    <div
      data-kit="skeleton"
      data-fill={props.fill || undefined}
      role="status"
      aria-busy="true"
      aria-label={props.label}
    >
      {Array.from({ length: props.lines ?? 3 }, (_, index) => (
        <KitSkeleton key={index} height={props.fill ? '100%' : '1em'} aria-hidden="true" />
      ))}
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
