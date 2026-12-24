/**
 * @jest-environment jsdom
 *
 * Scenario: an athlete starts an import or a library export, then opens another page; the phone's
 * sync runs too.
 *
 * Expected behaviour: the top bar draws one indicator while something runs, with the bytes done,
 * and none while nothing does. Closing the tab asks only while an upload is being sent or an export
 * is being saved. A finished transfer keeps its result line until dismissed, and dismissing the
 * last one removes the indicator. A running sync is listed with its step.
 */

import { fireEvent } from '@testing-library/react';
import { createInstance } from 'i18next';

import { TransferTray } from '../../../web/connect/shell/TransferTray';
import { trayRows, transferRunning } from '../../../web/connect/trayRows';
import type { LibraryExport, Upload } from '../../../web/connect/session';
import enGB from '../../i18n/locales/en-GB.json';
import { renderConnect } from '../__shared__/connectMantine';

const upload = (patch: Partial<Upload>): Upload => ({
  name: 'rides.zip',
  size: 91_000_000,
  done: 30_000_000,
  phase: 'sending',
  job: null,
  error: null,
  ...patch,
});

const libraryExport = (patch: Partial<LibraryExport>): LibraryExport => ({
  phase: 'reading',
  rides: 10,
  ridesDone: 10,
  written: 5_000_000,
  bytes: 20_000_000,
  unreadableOriginals: [],
  error: null,
  ...patch,
});

const route = { screen: 'feed', id: null, query: [] } as never;

const draw = (props: {
  upload?: Upload | null;
  libraryExport?: LibraryExport | null;
  sync?: { state: string; step: string | null; completed: number; total: number };
}) =>
  renderConnect(
    <TransferTray
      route={route}
      upload={props.upload ?? null}
      libraryExport={props.libraryExport ?? null}
      sync={(props.sync as never) ?? null}
      onCancelImport={() => undefined}
    />
  );

const unloadAsked = () => {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
};

describe('the transfer tray in the top bar', () => {
  it('draws the indicator for a sending upload and arms the leave guard', () => {
    const { container } = draw({ upload: upload({}) });
    const tray = container.querySelector('#topbar-tray');
    expect(tray).not.toBeNull();
    expect(tray?.textContent).toContain('30.0');
    expect(unloadAsked()).toBe(true);
  });

  it('draws nothing and does not guard when nothing runs', () => {
    const { container } = draw({});
    expect(container.querySelector('#topbar-tray')).toBeNull();
    expect(unloadAsked()).toBe(false);
  });

  it('guards a library export that is being saved, and releases it once it finished', () => {
    const view = draw({ libraryExport: libraryExport({}) });
    expect(unloadAsked()).toBe(true);
    view.unmount();
    draw({ libraryExport: libraryExport({ phase: 'finished' }) });
    expect(unloadAsked()).toBe(false);
  });

  it('keeps a finished export as a result line until it is dismissed', () => {
    const { container, getByRole } = draw({ libraryExport: libraryExport({ phase: 'finished' }) });
    expect(container.querySelector('#topbar-tray')).not.toBeNull();
    fireEvent.click(container.querySelector('#topbar-tray button') as HTMLElement);
    fireEvent.click(getByRole('button', { name: 'connectPage.tray.dismiss' }));
    expect(container.querySelector('#topbar-tray')).toBeNull();
  });

  it('words every export phase with every value its line takes, in the real English', async () => {
    const i18n = createInstance();
    await i18n.init({
      lng: 'en-GB',
      resources: { 'en-GB': { translation: enGB } } as never,
      interpolation: { escapeValue: false },
      initAsync: false,
    });
    const line = (patch: Partial<LibraryExport>) => {
      const row = trayRows({
        upload: null,
        libraryExport: libraryExport({ rides: 10, ridesDone: 3, ...patch }),
        sync: null,
      }).find((candidate) => candidate.id === 'export');
      return i18n.t(row?.text as never, row?.values as never) as string;
    };
    expect(line({ phase: 'building' })).toBe(
      'The phone is writing the archive: 3 of 10 activities'
    );
    for (const phase of ['building', 'reading', 'waiting', 'finished', 'failed'] as const) {
      expect(line({ phase })).not.toMatch(/\{\{/);
    }
  });

  it('lists a running sync with its step', () => {
    const rows = trayRows({
      upload: null,
      libraryExport: null,
      sync: { state: 'syncing', step: 'wellness', completed: 2, total: 8 } as never,
    });
    expect(rows.map((row) => row.id)).toEqual(['sync']);
    expect(transferRunning({ upload: null, libraryExport: null })).toBe(false);
  });
});
