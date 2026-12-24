// What the page shows while it is not connected: the pairing code, the banner
// over the page while the link waits for the phone, the page's frame in
// skeletons until a page can draw, the prompt to update it or
// to reload the page, and the note a screen shows when the phone lacks its method.

import { Component, useEffect, useRef, useState, type ReactNode } from 'react';
import type { ParseKeys } from 'i18next';
import { useTranslation } from 'react-i18next';

import { NOT_CONNECTED, STATUS, waitingKey, type PairView } from '../connection';
import type { Notice, State } from '../link';
import { ReadError, type ReadState } from '../query';
import { toQR } from '../qr';
import type { Woken } from '../wake';
import { Alert } from '../ui/Alert';
import { Button } from '../ui/Button';
import { EmptyState, ErrorState, Skeleton, type SkeletonShape } from '../ui/States';

const NOTICE: Record<Notice, ParseKeys> = {
  refused: 'connectPage.notice.refused',
  declined: 'connectPage.notice.declined',
  removed: 'connectPage.notice.removed',
  unreachable: 'connectPage.notice.unreachable',
  forgotten: 'connectPage.notice.forgotten',
  lapsed: 'connectPage.notice.lapsed',
};

/** The step the phone is on once the code is scanned, named where the code was. */
const CURRENT_STEP: Partial<Record<PairView, ParseKeys>> = {
  checking: 'connectPage.status.proving',
  confirm: 'connectPage.status.confirming',
};

export function PairPane({
  state,
  code,
  view,
  settings,
  resting,
  onResume,
}: {
  state: State;
  code: string | null;
  view: Exclude<PairView, 'failed'>;
  /** The page stopped minting codes after a long wait; `onResume` starts it again. */
  resting?: boolean;
  onResume?: () => void;
  /** How this page reaches the phone, set here so a first pairing can go to the phone's address. */
  settings?: ReactNode;
}) {
  const { t } = useTranslation();
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (code && canvas.current) drawCode(canvas.current, code);
  }, [code, view]);
  const notice = state.name === 'unpaired' || state.name === 'inviting' ? state.notice : undefined;
  const step = CURRENT_STEP[view];
  return (
    <section id="pair" data-testid="connect-pair">
      <h2>{t('connectPage.pair.heading')}</h2>
      <div className="pair-body">
        <div className="pair-code">
          {view === 'scan' ? (
            <canvas
              ref={canvas}
              id="code"
              width={360}
              height={360}
              aria-label={t('connectPage.pair.codeLabel')}
            />
          ) : null}
          {view === 'loading' && resting ? (
            <div id="pair-resting" className="pair-status" role="status">
              <p>{t('connectPage.waiting.resting')}</p>
              <Button id="pair-resume" variant="secondary" size="sm" onClick={onResume}>
                {t('connectPage.link.retry')}
              </Button>
            </div>
          ) : null}
          {view === 'loading' && !resting ? (
            <div className="pair-loading">
              <Skeleton lines={1} fill label={t('connectPage.pair.codeLabel')} />
            </div>
          ) : null}
          {step ? (
            <div id="pair-status" className="pair-status" role="status">
              <strong>{t(step)}</strong>
              <progress className="link-progress" aria-label={t(step)} />
            </div>
          ) : null}
          {notice ? (
            <p id="pair-notice" className="notice">
              {t(NOTICE[notice])}
            </p>
          ) : null}
        </div>
        <div className="pair-steps">
          <ol>
            <li>{t('connectPage.pair.step1')}</li>
            <li>{t('connectPage.pair.step2')}</li>
            <li>{t('connectPage.pair.step3')}</li>
            {step ? <li aria-current="step">{t(step)}</li> : null}
          </ol>
          <p className="pair-data">{t('connectPage.footer')}</p>
          {settings}
        </div>
      </div>
    </section>
  );
}

/** The pairing page when this browser cannot start: why, and a retry that starts again. */
export function UnsupportedPane({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <section id="pair">
      <h2>{t('connectPage.pair.heading')}</h2>
      <ErrorState
        title={t('connectPage.status.unsupported')}
        detail={t('connectPage.unsupported')}
        retryLabel={t('connectPage.link.retry')}
        onRetry={onRetry}
      />
    </section>
  );
}

/**
 * Canvas pixels a module is drawn at. The canvas is sized from the code, so a
 * larger code makes a larger canvas.
 */
const MODULE_PX = 5;

function drawCode(canvas: HTMLCanvasElement, text: string) {
  const modules = toQR(text);
  const size = Math.sqrt(modules.length);
  const quiet = 4;
  canvas.width = (size + quiet * 2) * MODULE_PX;
  canvas.height = canvas.width;
  const context = canvas.getContext('2d') as CanvasRenderingContext2D;
  const palette = getComputedStyle(document.documentElement);
  context.fillStyle = palette.getPropertyValue('--colour-neutral-0').trim();
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = palette.getPropertyValue('--colour-neutral-950').trim();
  const offset = quiet * MODULE_PX;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (modules[y * size + x])
        context.fillRect(offset + x * MODULE_PX, offset + y * MODULE_PX, MODULE_PX, MODULE_PX);
    }
  }
}

/**
 * The banner over the page while the link is trying: what the link is doing, why
 * it is doing it, and a retry that does not wait for the next attempt.
 */
export function LinkBanner({
  state,
  onRetry,
  onNotify,
  woken,
  resting,
}: {
  state: State;
  onRetry: () => void;
  /** Ask the phone for a notification, offered once the athlete put it away or the wait ran long. */
  onNotify?: () => void;
  /** What the page knows of the wake it sent. */
  woken?: Pick<Woken, 'answer'> | null;
  /** The page stopped trying after a long wait, and the retry starts it again. */
  resting?: boolean;
}) {
  const { t } = useTranslation();
  const label = t(STATUS[state.name]);
  return (
    <div id="link-banner" className="link-banner" role="status">
      <div className="link-banner-text">
        <strong>{label}</strong>
        <span>{t(waitingKey(state, resting))}</span>
      </div>
      {resting || (state.name === 'waiting' && state.reason === 'disconnected') ? null : (
        <progress className="link-progress" aria-label={label} />
      )}
      <Button id="link-retry" variant="secondary" size="sm" onClick={onRetry}>
        {t('connectPage.link.retry')}
      </Button>
      {onNotify && state.name === 'waiting' && (state.reason !== undefined || state.long) ? (
        <>
          <Button id="link-notify" variant="secondary" size="sm" onClick={onNotify}>
            {t('connectPage.sync.notifyPhone')}
          </Button>
          {woken?.answer === 'sent' ? (
            <span id="link-notify-answer">{t('connectPage.sync.notifySent')}</span>
          ) : woken?.answer === 'refused' ? (
            <span id="link-notify-answer">{t('connectPage.sync.notifyRefused')}</span>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

/**
 * The page's frame in skeletons while the link is made and nothing is held: the header row, the
 * list and the preview beside it, so the pane is the page's shape before the phone answers. The
 * banner above names the wait, so the frame is hidden from assistive technology.
 */
export function LoadingFrame() {
  const { t } = useTranslation();
  const label = t('connectPage.read.loading');
  return (
    <div id="shell-loading" className="shell-loading" aria-hidden="true">
      <div className="shell-loading-head">
        <Skeleton lines={1} label={label} />
      </div>
      <div className="shell-loading-panes">
        <Skeleton shape="rows" lines={8} label={label} />
        <Skeleton shape="text" lines={4} label={label} />
      </div>
    </div>
  );
}

const READ_FAILURE: Record<Exclude<ReadError['kind'], 'unsupported'>, ParseKeys> = {
  timeout: 'connectPage.read.timeout',
  failed: 'connectPage.read.failed',
};

/**
 * What a panel shows in place of its answer when the read failed. A phone that
 * lacks the method is one short line, since the page says once that the phone
 * needs an update; a timeout or a refusal names what it could not read, keeps
 * its reason as the detail, and offers to ask again. It is a status, so a page
 * with several failed panels announces none of them as an alert.
 */
export function ReadNotice({
  error,
  subject,
  onRetry,
}: {
  error: ReadError;
  /** The panel's own name, already in the page's language. */
  subject: string;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  if (error.kind === 'unsupported') {
    return (
      <div data-read-error="unsupported">
        <EmptyState title={t('connectPage.read.unsupported')} />
      </div>
    );
  }
  // A read with no phone to ask is not a failure of the phone: it needs the phone, and says so.
  const away = error.message === NOT_CONNECTED;
  return (
    <div data-read-error={away ? 'needsPhone' : error.kind}>
      <ErrorState
        role="status"
        title={
          away ? t('connectPage.sync.needsPhone') : t('connectPage.read.failedSubject', { subject })
        }
        detail={away ? subject : t(READ_FAILURE[error.kind])}
        retryLabel={away ? t('connectPage.sync.tryAgain') : t('connectPage.read.retry')}
        onRetry={onRetry}
      />
    </div>
  );
}

/**
 * The one banner a page shows when the phone lacks a method a read asked for:
 * what to do, once, dismissible, instead of the same paragraph in every panel.
 */
export function PhoneUpdateBanner() {
  const { t } = useTranslation();
  const [dismissed, setDismissed] = useState(false);
  if (dismissed) return null;
  return (
    <Alert tone="error" id="phone-update-banner">
      <strong>{t('connectPage.update.heading')}</strong> {t('connectPage.update.banner')}{' '}
      <Button variant="secondary" size="sm" onClick={() => setDismissed(true)}>
        {t('connectPage.update.dismiss')}
      </Button>
    </Alert>
  );
}

function KeyedNotice({
  error,
  subject,
  onRetry,
}: {
  error: ReadError;
  subject: ParseKeys;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  return <ReadNotice error={error} subject={t(subject)} onRetry={onRetry} />;
}

/**
 * One read drawn in place: a skeleton until the first answer, the typed
 * state when it failed with nothing held, and the answer otherwise. Older
 * data stays on screen while it is read again.
 */
export function Reading<T>({
  read,
  subject,
  shape,
  children,
}: {
  read: ReadState<T> & { retry: () => void };
  /** The panel's own name, which a failure says it could not read. */
  subject: ParseKeys;
  /** The layout the loading placeholder takes, so the panel does not jump when the answer lands. */
  shape?: SkeletonShape;
  children: (data: T) => ReactNode;
}) {
  const { t } = useTranslation();
  if (read.data !== undefined) {
    return (
      <div
        className="reading"
        data-refreshing={read.refreshing || undefined}
        aria-busy={read.refreshing ? 'true' : undefined}
      >
        {read.refreshing ? (
          <progress className="reading-progress" aria-label={t('connectPage.read.loading')} />
        ) : null}
        {read.error ? (
          <KeyedNotice error={read.error} subject={subject} onRetry={read.retry} />
        ) : null}
        {children(read.data)}
      </div>
    );
  }
  if (read.error) return <KeyedNotice error={read.error} subject={subject} onRetry={read.retry} />;
  if (read.loading) {
    return (
      <div>
        <Skeleton shape={shape} label={t('connectPage.read.loading')} />
      </div>
    );
  }
  return null;
}

export function UpdatePane({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <section id="update">
      <h2>{t('connectPage.update.heading')}</h2>
      <p>{t('connectPage.update.body')}</p>
      <Button id="update-retry" variant="secondary" size="sm" onClick={onRetry}>
        {t('connectPage.link.retry')}
      </Button>
    </section>
  );
}

/** The phone is newer than this page, and a reload did not bring the matching build. */
export function ReloadPane({ onReload }: { onReload: () => void }) {
  const { t } = useTranslation();
  return (
    <section id="reload">
      <h2>{t('connectPage.reload.heading')}</h2>
      <p>{t('connectPage.reload.body')}</p>
      <Button id="reload-page" variant="secondary" size="sm" onClick={onReload}>
        {t('connectPage.reload.action')}
      </Button>
    </section>
  );
}

/** A page that threw while drawing, in the page's place so the rest of the frame stays. */
export function FailedPagePane({ onReload }: { onReload: () => void }) {
  const { t } = useTranslation();
  return (
    <section id="page-failed">
      <h2>{t('connectPage.pageFailed.heading')}</h2>
      <Alert tone="error">{t('connectPage.pageFailed.body')}</Alert>
      <Button variant="secondary" size="sm" onClick={onReload}>
        {t('connectPage.reload.action')}
      </Button>
    </section>
  );
}

/**
 * Draws one panel and, when drawing it throws, the failed read state in its
 * place with a retry, so an answer the page cannot draw spoils that panel and
 * not the page. A new `resetKey` draws the panel again.
 */
export class ReadBoundary extends Component<
  { method: string; subject: ParseKeys; resetKey?: unknown; children: ReactNode },
  { failed: boolean }
> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override componentDidUpdate(before: { resetKey?: unknown }) {
    if (this.state.failed && before.resetKey !== this.props.resetKey)
      this.setState({ failed: false });
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <KeyedNotice
        error={new ReadError('failed', this.props.method)}
        subject={this.props.subject}
        onRetry={() => this.setState({ failed: false })}
      />
    );
  }
}
