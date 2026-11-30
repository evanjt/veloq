// The page's component-kit provider. The page's CSP allows inline styles, so the provider injects
// the kit's variables and global classes, built from the Veloq theme. The colour scheme is the
// page's own choice: the kit reads and writes it through a manager over `appearance.ts`, so the
// kit and the page share one owner. There is no colour-scheme script, as scripts stay `'self'`.

import {
  MantineProvider,
  type MantineColorScheme,
  type MantineColorSchemeManager,
} from '@mantine/core';
import type { ReactNode } from 'react';

import { onThemeChange, readTheme, setTheme, type ThemeChoice } from '../appearance';
import { veloqCssVariables, veloqTheme } from './theme';

const toKit = (choice: ThemeChoice): MantineColorScheme => (choice === 'system' ? 'auto' : choice);
const fromKit = (scheme: MantineColorScheme): ThemeChoice =>
  scheme === 'auto' ? 'system' : scheme;

/** A colour scheme manager that keeps the page's choice under the page's key. */
export function connectColorSchemeManager(): MantineColorSchemeManager {
  let stop: (() => void) | null = null;
  return {
    get: () => toKit(readTheme()),
    set: (scheme) => setTheme(fromKit(scheme)),
    subscribe: (handler) => {
      stop?.();
      stop = onThemeChange((choice) => handler(toKit(choice)));
    },
    unsubscribe: () => {
      stop?.();
      stop = null;
    },
    clear: () => setTheme('system'),
  };
}

const manager = connectColorSchemeManager();

// The kit marks the page's root element with the colour scheme. A render with no page to mark, such
// as the server render the page's tests use, has no root.
const rootElement = () =>
  typeof document !== 'undefined' && typeof document.documentElement?.setAttribute === 'function'
    ? document.documentElement
    : undefined;

export function ConnectProvider(props: { children: ReactNode; env?: 'default' | 'test' }) {
  return (
    <MantineProvider
      theme={veloqTheme}
      cssVariablesResolver={veloqCssVariables}
      env={props.env ?? 'default'}
      colorSchemeManager={manager}
      getRootElement={rootElement}
    >
      {props.children}
    </MantineProvider>
  );
}
