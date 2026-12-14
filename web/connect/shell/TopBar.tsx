// The top bar, left to right: the trail (the sidebar group, then the pages
// above) and the screen's title, then the one search, the live session while
// the phone records one, the link's status and the account menu.

import { useTranslation } from 'react-i18next';
import { useEffect, useState, type RefObject } from 'react';

import { ConnectionChip } from '../ConnectionChip';
import { canRetry } from '../connection';
import { controlKeyLabel } from '../keySheet';
import type { State } from '../link';
import type { ThemeChoice } from '../appearance';
import { trail, type PageInfo } from '../pages';
import type { Route } from '../router';
import type { Session, Snapshot } from '../session';
import type { SyncView } from '../sync';
import type { Woken } from '../wake';
import { useRead } from '../useRead';
import { Button } from '../ui/Button';
import { AccountMenu } from './AccountMenu';
import { ConnectorHelp } from './ConnectorHelp';
import { pageTitle } from './documentTitle';
import { LiveSessionLink } from './LiveSessionLink';
import { TransferTray } from './TransferTray';

export function TopBar({
  session,
  snapshot,
  route,
  state,
  failed,
  phoneLacks,
  since,
  copy,
  woken,
  page,
  name,
  titleRef,
  connected,
  pairing,
  onLanguage,
  theme,
  onTheme,
  onPalette,
  shortcuts,
  onShortcuts,
}: {
  session: Session;
  /** The session's transfers, which the tray lists. */
  snapshot: Pick<Snapshot, 'upload' | 'libraryExport'>;
  route: Route;
  state: State;
  failed: boolean;
  phoneLacks: boolean;
  since: number | null;
  copy: SyncView;
  woken: Pick<Woken, 'answer'> | null;
  /** The page on view; absent until the link is connected. */
  page: PageInfo | null;
  /** What a page that shows one named thing has named it, or null while it loads. */
  name: string | null;
  /** The heading, which the shell focuses when the page changes. */
  titleRef: RefObject<HTMLHeadingElement | null>;
  connected: boolean;
  pairing: boolean;
  onLanguage: (tag: string) => void;
  theme: ThemeChoice;
  onTheme: (choice: ThemeChoice) => void;
  onPalette: () => void;
  /** Whether the single-key shortcuts are on. */
  shortcuts: boolean;
  onShortcuts: (on: boolean) => void;
}) {
  const { t } = useTranslation();
  const [keepCopy, setKeepCopy] = useState<boolean | null>(null);
  useEffect(() => {
    let current = true;
    void session.keepsCopy().then((on) => current && setKeepCopy(on));
    return () => {
      current = false;
    };
  }, [session]);
  const title = page ? pageTitle(page, name, t) : 'Veloq';
  const crumbs = page ? trail(page, title, (key) => t(key)) : [];
  const device = state.name === 'connected' && state.device ? state.device : null;
  const phone = pairing ? null : (device ?? t('connectPage.yourPhone'));
  return (
    <header id="topbar">
      <div className="heading">
        {crumbs.length > 0 ? (
          <nav id="breadcrumb" aria-label={t('connectPage.nav.breadcrumb')}>
            <ol>
              {crumbs.map((crumb) => (
                <li key={crumb.href ?? crumb.text}>
                  {crumb.href ? <a href={crumb.href}>{crumb.text}</a> : crumb.text}
                </li>
              ))}
            </ol>
          </nav>
        ) : null}
        <h1 ref={titleRef} tabIndex={-1}>
          {title}
        </h1>
      </div>
      {connected ? (
        <Button
          id="topbar-search"
          variant="secondary"
          size="sm"
          aria-haspopup="dialog"
          onClick={onPalette}
        >
          <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false">
            <circle
              cx="11"
              cy="11"
              r="6"
              fill="none"
              stroke="currentColor"
              style={{ strokeWidth: 'var(--stroke-icon)' }}
            />
            <path
              d="M16 16l4 4"
              stroke="currentColor"
              style={{ strokeWidth: 'var(--stroke-icon)' }}
              strokeLinecap="round"
            />
          </svg>
          <span className="topbar-search-text">{t('connectPage.nav.search')}</span>
          <kbd>{controlKeyLabel(navigator.platform, t('connectPage.keys.control'))} K</kbd>
        </Button>
      ) : null}
      {connected ? <LiveSessionLink /> : null}
      {connected ? <Tray session={session} snapshot={snapshot} route={route} /> : null}
      <ConnectionChip
        session={session}
        state={state}
        failed={failed}
        phoneLacks={phoneLacks}
        since={since}
        copy={copy}
        woken={woken}
      />
      <ConnectorHelp />
      <AccountMenu
        phone={phone}
        device={device}
        onLanguage={onLanguage}
        theme={theme}
        onTheme={onTheme}
        shortcuts={shortcuts}
        onShortcuts={onShortcuts}
        onRetry={canRetry(state) ? session.retry : null}
        keepCopy={pairing ? null : keepCopy}
        onKeepCopy={(on) => {
          setKeepCopy(on);
          void session.setKeepsCopy(on);
        }}
        connected={connected}
        onUnlink={pairing ? null : session.unlink}
      />
    </header>
  );
}

/** The tray with the phone's sync read beside the session's own transfers. */
function Tray({
  session,
  snapshot,
  route,
}: {
  session: Session;
  snapshot: Pick<Snapshot, 'upload' | 'libraryExport'>;
  route: Route;
}) {
  const sync = useRead('status.sync', {} as never);
  return (
    <TransferTray
      route={route}
      upload={snapshot.upload}
      libraryExport={snapshot.libraryExport}
      sync={sync.data ?? null}
      onCancelImport={session.stopImport}
    />
  );
}
