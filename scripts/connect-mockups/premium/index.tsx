// Mounts a premium mock-up over the connect page once the page has drawn. The page supplies the
// colour tokens, the fonts and the stylesheet of its body drawing; the mock-up itself is Mantine
// components under the Veloq theme.

import '@mantine/core/styles.css';

import { MantineProvider } from '@mantine/core';
import { createRoot } from 'react-dom/client';

import { veloqTheme } from '../../../web/connect/ui/theme';
import { PAGES } from './pages';

declare global {
  interface Window {
    premiumRun: (name: string) => void;
    premiumDone?: boolean;
    premiumError?: string;
  }
}

// Mantine reads its white as the colour of a filled control's label and of a default control's
// label in the dark scheme, and its black as the light scheme's text. The page's surface and text
// roles swap with the scheme, so they stay out of those two slots.
const theme = {
  ...veloqTheme,
  white: 'var(--colour-neutral-0)',
  black: 'var(--colour-text-primary)',
};

const RULES = `
.mantine-Badge-root { text-transform: none; letter-spacing: 0; }
.mantine-Button-root[data-variant='filled'] { color: var(--colour-control-on); }
.mantine-Badge-root[data-variant='filled'] { color: var(--colour-control-on); }
`;

window.premiumRun = (name) => {
  const Page = PAGES[name];
  if (!Page) {
    window.premiumError = `no premium mock-up named ${name}`;
    return;
  }
  const rules = document.createElement('style');
  rules.textContent = RULES;
  document.head.append(rules);
  document.querySelector<HTMLElement>('#app')?.style.setProperty('display', 'none');
  const host = document.createElement('main');
  host.id = 'premium-mockup';
  host.style.cssText = 'position:fixed;inset:0;z-index:99999;overflow:hidden';
  document.body.append(host);
  const dark = matchMedia('(prefers-color-scheme: dark)').matches;
  createRoot(host).render(
    <MantineProvider theme={theme} forceColorScheme={dark ? 'dark' : 'light'}>
      <Page />
    </MantineProvider>
  );
  setTimeout(() => {
    window.premiumDone = true;
  }, 600);
};
