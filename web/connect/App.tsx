// The connect page's shell: a top bar that names the screen, a sidebar of the
// pages, and one content pane that scrolls. The page on view is drawn by its
// own module under `pages/`; what is here is the session, the address and the
// keys every page shares. Once the link has connected, the page on view stays
// mounted through a drop and a reconnect, dimmed under a banner, so the athlete
// keeps their place while the link tries again. A copy a pass has filled is read
// while the phone is away: its pages stay live, and only writes wait for the phone.

import {
  lazy,
  Suspense,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type MouseEvent,
} from 'react';

import { flipTheme, systemPrefersDark, useTheme } from './appearance';
import { setUnitSystem } from './format';
import { rememberList } from './listMemory';
import { MAP_PAGES, pageFor } from './pages';
import { preloadRenderer } from './map/renderer';
import { PAGES, preloadPagesWhenIdle } from './pages/index';
import { controlKeyLabel } from './keySheet';
import { driveListKey, driveNeighbourKey } from './listHandle';
import { closeDetailRoute, escapeTarget, go, keyAction, parse } from './router';
import type { Session } from './session';
import { KEPT_LABELS } from './settings';
import { useSettingsReads } from './settingsReads';
import { useLiveNow } from './useLiveSession';
import { PhoneInFront } from './useRead';
import { SavedViewsPalette } from './SavedViewsPalette';
import { openTray } from './trayOpen';
import { PAIRING, isLinking, pairView } from './connection';
import { useLabelTarget } from './labelTarget';
import { LinkPane } from './LinkPane';
import { exportLibraryAction, openAddress, settingRowActions } from './paletteActions';
import { CHORD_WINDOW_MS, chordStep, digitTarget, isPaletteKey, pageHref } from './palette';
import { registerShortcuts, useSingleKeyShortcuts } from './shortcuts';
import { documentTitle } from './shell/documentTitle';
import { PageBoundary } from './shell/PageBoundary';
import { OpenPaletteContext } from './shell/openPalette';
import { STRENGTH_METHOD } from './importFiles';
import { PageDrop } from './shell/PageDrop';
import { PageNameContext } from './shell/pageName';
import { Sidebar, useCollapsed } from './shell/Sidebar';
import {
  LinkBanner,
  LoadingFrame,
  PairPane,
  PhoneUpdateBanner,
  ReloadPane,
  UnsupportedPane,
  UpdatePane,
} from './shell/StatePanes';
import { TopBar } from './shell/TopBar';
import { ShellFrame } from './ui/ShellFrame';
import { Skeleton } from './ui/States';
import type { State } from './link';
import { useTranslation } from 'react-i18next';

// Opened by a key, so each is fetched the first time it is asked for.
const KeysPane = lazy(() => import('./shell/KeysPane').then((m) => ({ default: m.KeysPane })));
const CommandPalette = lazy(() =>
  import('./shell/CommandPalette').then((m) => ({ default: m.CommandPalette }))
);

const LabelDialog = lazy(() => import('./LabelDialog').then((m) => ({ default: m.LabelDialog })));

/** Fetches the dialog the first time a selection asks for it. */
function LabelDialogHost() {
  const target = useLabelTarget();
  return target === null ? null : (
    <Suspense fallback={null}>
      <LabelDialog key={target.ids.join(',')} target={target} />
    </Suspense>
  );
}

function subscribeToHash(listener: () => void) {
  window.addEventListener('hashchange', listener);
  return () => window.removeEventListener('hashchange', listener);
}

/**
 * A dial that follows a failure: the box for the phone's address stays mounted through it, or the
 * text typed there is lost at every retry. A first dial (attempt 0, nothing held, no relay room
 * kept) is not one.
 */
function retrying(state: Extract<State, { name: 'connecting' }>) {
  return !!state.unreachable || !!state.held || (!!state.direct && state.attempt > 0);
}

/** The hash names the route, so the skip link moves focus instead of following it. */
function skipToContent(event: MouseEvent<HTMLAnchorElement>) {
  event.preventDefault();
  document.getElementById('content')?.focus();
}

/**
 * How long the page that was on view stays drawn while the next page's script is fetched, before a
 * placeholder takes its place: a page whose script is held shows within it.
 */
const SLOW_PAGE_MS = 200;

/** The shell every page is drawn in. Its toasts come from the one host WriteToasts mounts above it. */
export function App(props: { session: Session; onLanguage: (tag: string) => void }) {
  return <Shell {...props} />;
}

function Shell({ session, onLanguage }: { session: Session; onLanguage: (tag: string) => void }) {
  const { t } = useTranslation();
  const snapshot = useSyncExternalStore(session.subscribe, session.get);
  const copy = useSyncExternalStore(session.sync.subscribe, session.sync.get);
  const hash = useSyncExternalStore(subscribeToHash, () => location.hash);
  // A list opened by the address bar or Back is remembered for the crumb of the pages above it.
  useEffect(() => rememberList(hash), [hash]);
  const [keysOpen, setKeysOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [singleKeys, setSingleKeys] = useSingleKeyShortcuts();
  const chordAt = useRef<number | null>(null);
  const toggleSidebarRef = useRef<() => void>(() => {});
  const [kept, toggleKept] = useCollapsed();
  // The map is the whole page, so its sidebar starts folded to the rail and opens for the visit only.
  const [mapRailOpen, setMapRailOpen] = useState(false);
  const [named, setNamed] = useState<{ route: string; name: string | null } | null>(null);
  const [theme, chooseTheme] = useTheme();
  // The palette offers the live session only while the phone is recording one.
  const liveRunning = useLiveNow() !== null;

  const { state } = snapshot;
  const connected = state.name === 'connected';
  const pairing = PAIRING.has(state.name);
  const view = pairView(snapshot);
  const linking = isLinking(state);
  // A held copy is drawn as it is, with the chip saying how old it is; the banner is for a page
  // with nothing to show yet, and for one signed out, whatever the age of the copy it keeps.
  const banner = linking && (!snapshot.held || copy.asOf === null);
  // The line that says changes need the phone is in place from the first connected frame, empty,
  // so it does not push the page down when the first pass settles the copy's age.
  const copyShown = snapshot.held && (connected || copy.asOf !== null);
  // A page is on view once the link has connected: live while connected, and held
  // drawn as it is while the link tries again. The session says whether it is held.
  const holding = snapshot.held && linking;
  // A held copy can be read without the phone, so its pages, the sidebar and the palette stay live
  // and only a write waits; a page held with nothing kept stays dimmed under the banner.
  const live = connected || (holding && !banner);
  const route = parse(hash);
  const onMap = route.screen === 'map';
  const collapsed = onMap ? !mapRailOpen : kept;
  const toggleSidebar = onMap ? () => setMapRailOpen((open) => !open) : toggleKept;
  const page = connected || holding ? pageFor(route) : null;
  // The page drawn follows the address one render behind, so a page whose script is not yet held
  // keeps the page that was on view in place until it can draw.
  const shownHash = useDeferredValue(hash);
  const shownRoute = useMemo(() => parse(shownHash), [shownHash]);
  const shownPage = connected || holding ? pageFor(shownRoute) : null;
  const Page = shownPage ? PAGES[shownPage.key].Component : null;
  const arriving = shownHash !== hash;
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!arriving) return undefined;
    const timer = setTimeout(() => setSlow(true), SLOW_PAGE_MS);
    return () => {
      clearTimeout(timer);
      setSlow(false);
    };
  }, [arriving]);
  const pageRendered = Page !== null;
  useEffect(() => (pageRendered ? preloadPagesWhenIdle() : undefined), [pageRendered]);

  const { reads } = useSettingsReads();
  setUnitSystem(reads['settings.profile']?.unitSystem === 'imperial' ? 'imperial' : 'metric');

  // A page with a map starts the renderer's load as soon as the route is known, before its reads
  // answer, so the map is no later than it was when the renderer was in the head.
  const drawsMap = MAP_PAGES.has(pageFor(route).key);
  useEffect(() => {
    if (drawsMap) preloadRenderer();
  }, [drawsMap]);

  useEffect(() => {
    if (!live) return undefined;
    function onKey(event: KeyboardEvent) {
      if (isPaletteKey(event)) {
        event.preventDefault();
        setPaletteOpen((open) => !open);
        return;
      }
      const action = keyAction(
        {
          key: event.key,
          target: event.target as HTMLElement | null,
          ctrlKey: event.ctrlKey,
          metaKey: event.metaKey,
          altKey: event.altKey,
        },
        singleKeys
      );
      const chord = chordStep(
        {
          key: event.key,
          target: event.target as HTMLElement | null,
          ctrlKey: event.ctrlKey,
          metaKey: event.metaKey,
          altKey: event.altKey,
        },
        chordAt.current !== null && Date.now() - chordAt.current <= CHORD_WINDOW_MS,
        singleKeys
      );
      chordAt.current = chord.armed ? Date.now() : null;
      if (chord.page) {
        event.preventDefault();
        location.hash = pageHref(chord.page, parse(location.hash));
        return;
      }
      if (!action) return;
      if (action.do === 'digit') {
        const target = digitTarget(String(action.digit));
        if (target) {
          event.preventDefault();
          location.hash = pageHref(target, parse(location.hash));
        }
      } else if (action.do === 'palette') {
        event.preventDefault();
        setPaletteOpen(true);
      } else if (action.do === 'closeDetail') {
        const route = parse(location.hash);
        const openCard = route.screen === 'insights' && route.query.some(([key]) => key === 'card');
        const next = openCard
          ? event.defaultPrevented
            ? null
            : closeDetailRoute(route)
          : escapeTarget(route, event.defaultPrevented);
        if (next) go(next);
      } else if (action.do === 'help') {
        setKeysOpen((open) => !open);
      } else if (
        !event.defaultPrevented &&
        (driveNeighbourKey(event.key, action, event.target as HTMLElement) ||
          driveListKey(action, event.target as HTMLElement))
      ) {
        event.preventDefault();
      }
    }
    document.addEventListener('keydown', onKey);
    const unregister = registerShortcuts([
      {
        keys: [controlKeyLabel(navigator.platform, t('connectPage.keys.control')), 'K'],
        label: 'connectPage.keys.palette',
        group: 'shell',
      },
      ...(singleKeys
        ? [{ keys: ['/'], label: 'connectPage.keys.search' as const, group: 'shell' as const }]
        : []),
      ...(singleKeys
        ? [{ keys: ['?'], label: 'connectPage.keys.list' as const, group: 'shell' as const }]
        : []),
    ]);
    return () => {
      document.removeEventListener('keydown', onKey);
      unregister();
      setKeysOpen(false);
      setPaletteOpen(false);
    };
  }, [live, t, singleKeys]);

  useEffect(() => {
    toggleSidebarRef.current = toggleSidebar;
  });

  const paletteActions = useMemo(
    () => [
      ...(liveRunning
        ? [
            {
              id: 'live',
              label: t('connectPage.live.heading'),
              run: () => go(parse('#/live')),
            },
          ]
        : []),
      {
        id: 'sidebar',
        label: t('connectPage.palette.toggleSidebar'),
        run: () => toggleSidebarRef.current(),
      },
      {
        id: 'theme',
        label: t('connectPage.palette.toggleTheme'),
        run: () => chooseTheme(flipTheme(theme, systemPrefersDark())),
      },
      { id: 'keys', label: t('connectPage.palette.showKeys'), run: () => setKeysOpen(true) },
      { id: 'tray', label: t('connectPage.tray.title'), run: openTray },
      exportLibraryAction(t('connectPage.palette.exportLibrary'), openAddress),
      ...settingRowActions(
        (row) =>
          t('connectPage.settings.search.palette', {
            name: t(row.label),
            place: t(KEPT_LABELS[row.kept]),
          }),
        openAddress
      ),
    ],
    [t, theme, chooseTheme, liveRunning]
  );

  // A name belongs to the address that gave it, so one page's is never read under another's title.
  const address = `${route.screen}/${route.id ?? ''}`;
  const shownAddress = `${shownRoute.screen}/${shownRoute.id ?? ''}`;
  const nameThePage = useMemo(
    () => (next: string | null) => setNamed({ route: shownAddress, name: next }),
    [shownAddress]
  );
  const name = named?.route === address && shownAddress === address ? named.name : null;
  const openPalette = useCallback(() => setPaletteOpen(true), []);

  const title = documentTitle(page, name, state, t);
  useEffect(() => {
    document.title = title;
  }, [title]);

  // A page change moves focus to the top bar's heading, so a keyboard or screen reader user
  // hears the page change. The address decides it: a filter or selection written into the hash
  // on the same page keeps focus where it is.
  const titleRef = useRef<HTMLHeadingElement>(null);
  const addressShown = useRef(address);
  useEffect(() => {
    if (addressShown.current === address) return;
    addressShown.current = address;
    titleRef.current?.focus();
  }, [address]);

  return (
    <ShellFrame
      collapsed={collapsed}
      before={
        <a className="skip-link" href="#content" onClick={skipToContent}>
          {t('connectPage.nav.skipToContent')}
        </a>
      }
      header={
        <TopBar
          session={session}
          snapshot={snapshot}
          route={route}
          state={state}
          failed={snapshot.failed}
          phoneLacks={snapshot.missingMethod !== null}
          since={snapshot.connectedSince}
          copy={copy}
          woken={snapshot.woken}
          page={page}
          name={name}
          titleRef={titleRef}
          connected={connected}
          pairing={pairing}
          onLanguage={onLanguage}
          theme={theme}
          onTheme={chooseTheme}
          onPalette={() => setPaletteOpen(true)}
          shortcuts={singleKeys}
          onShortcuts={setSingleKeys}
        />
      }
      navbar={
        // The sidebar is drawn from the first frame, before the browser has read whether it is
        // paired, and through a link being made, so the pane beside it keeps its width when the
        // phone answers. It is inert until then, or until a held copy can be read.
        !snapshot.started || connected || linking ? (
          <div className="sidebar-slot" inert={live ? undefined : true}>
            <Sidebar
              current={pageFor(route).nav}
              route={route}
              collapsed={collapsed}
              onToggle={toggleSidebar}
              chords={singleKeys}
            />
          </div>
        ) : null
      }
    >
      <div id="content" tabIndex={-1}>
        <PageDrop
          enabled={connected}
          workouts={route.screen === 'workouts' && session.queries.lists(STRENGTH_METHOD)}
        />
        {view === 'failed' ? <UnsupportedPane onRetry={() => void session.start()} /> : null}
        {pairing && snapshot.started && view !== 'failed' ? (
          <PairPane
            state={state}
            code={snapshot.code}
            view={view}
            resting={snapshot.resting}
            onResume={session.resume}
            settings={view === 'scan' ? <LinkPane session={session} /> : null}
          />
        ) : null}
        {banner ? (
          <LinkBanner
            state={state}
            onRetry={session.retry}
            onNotify={session.wakePhone}
            woken={snapshot.woken}
            resting={snapshot.resting}
          />
        ) : null}
        {banner &&
        (state.name === 'waiting' || (state.name === 'connecting' && retrying(state))) ? (
          <LinkPane session={session} open />
        ) : null}
        {banner && !Page ? <LoadingFrame /> : null}
        {copyShown ? (
          <p id="needs-phone" className="notice needs-phone" role="status">
            {connected ? '' : t('connectPage.sync.needsPhoneWrite')}
          </p>
        ) : null}
        {snapshot.writeNotice ? (
          <p id="write-notice" className="notice" role="status">
            {t(snapshot.writeNotice)}
          </p>
        ) : null}
        {state.name === 'update' && <UpdatePane onRetry={session.retry} />}
        {state.name === 'reload' && <ReloadPane onReload={() => location.reload()} />}
        {connected && snapshot.missingMethod !== null ? <PhoneUpdateBanner /> : null}
        {Page ? (
          <div
            className="page-body"
            data-dimmed={live ? undefined : ''}
            inert={live ? undefined : true}
          >
            <PhoneInFront.Provider value={connected}>
              <PageNameContext.Provider value={nameThePage}>
                <OpenPaletteContext.Provider value={openPalette}>
                  {arriving && slow ? (
                    <Skeleton shape="rows" lines={5} label={t('connectPage.read.loading')} />
                  ) : (
                    <PageBoundary
                      Page={Page}
                      pageProps={{ session, snapshot, route: shownRoute }}
                      fallback={
                        <Skeleton shape="rows" lines={5} label={t('connectPage.read.loading')} />
                      }
                    />
                  )}
                </OpenPaletteContext.Provider>
              </PageNameContext.Provider>
            </PhoneInFront.Provider>
          </div>
        ) : null}
        {live ? <SavedViewsPalette /> : null}
        {connected ? <LabelDialogHost /> : null}
        {live && keysOpen ? (
          <Suspense fallback={null}>
            <KeysPane singleKeys={singleKeys} open onClose={() => setKeysOpen(false)} />
          </Suspense>
        ) : null}
        {live && paletteOpen ? (
          <Suspense fallback={null}>
            <CommandPalette
              open
              onClose={() => setPaletteOpen(false)}
              navigate={go}
              recents={session.recents}
              route={route}
              actions={paletteActions}
            />
          </Suspense>
        ) : null}
      </div>
    </ShellFrame>
  );
}
