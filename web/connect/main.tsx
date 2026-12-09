// The connect page's start: the session over the window's own APIs, drawn by
// React into #app.

import { createRoot } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';

import { App } from './App';
import { applyTextSize, applyTheme, readTextSize, readTheme } from './appearance';
import { bindI18n } from './shims/appI18n';
import { setNumberLocale } from './format';
import { browserLocaleEnv, changeLanguage, startI18n } from './i18n';
import { pageFor } from './pages';
import { PAGES } from './pages/index';
import { parse, restore } from './router';
import { browserEnvironment, createSession } from './session';
import { WriteToasts } from './shell/WriteToasts';
import { ConnectProvider } from './ui/Provider';
import { QueryProvider } from './useRead';

const session = createSession(browserEnvironment());
const container = document.getElementById('app');
if (!container) throw new Error('the page has no #app');
// Before the first render, so a page kept dark does not open light for a frame.
applyTheme(readTheme());
applyTextSize(readTextSize());

// The page the address names is fetched while the locale and the link are made ready.
void PAGES[pageFor(parse(location.hash)).key].preload();

const localeEnv = browserLocaleEnv();
const { locale, i18n } = await startI18n(localeEnv);
setNumberLocale(locale);
bindI18n(i18n);
document.title = i18n.t('connectPage.title');

createRoot(container).render(
  <I18nextProvider i18n={i18n}>
    <ConnectProvider>
      <QueryProvider client={session.queries}>
        <WriteToasts>
          <App
            session={session}
            onLanguage={(tag) =>
              void changeLanguage(localeEnv, i18n, tag).then(() => setNumberLocale(tag))
            }
          />
        </WriteToasts>
      </QueryProvider>
    </ConnectProvider>
  </I18nextProvider>
);

if (!location.hash) history.replaceState(null, '', restore(parse(location.hash), location.hash));
void session.start();
