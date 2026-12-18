/**
 * @jest-environment jsdom
 *
 * Scenario: the account menu holds unlinking behind a confirm, so a press on Unlink asks
 * before the link is dropped.
 *
 * Expected behaviour: Unlink closes the menu and opens a confirm that names the phone and says
 * a new scan is needed; Cancel and Escape leave the link as it was; only the confirm's own
 * Unlink calls `onUnlink`, once.
 */

import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { createInstance } from 'i18next';
import { initReactI18next } from 'react-i18next';

import english from '../../i18n/locales/en-GB.json';
import { AccountMenu } from '../../../web/connect/shell/AccountMenu';
import { PairPane } from '../../../web/connect/shell/StatePanes';
import { renderConnect } from '../__shared__/connectMantine';

const PHONE = 'Sam’s phone';

beforeAll(async () => {
  await createInstance()
    .use(initReactI18next)
    .init({
      lng: 'en-GB',
      resources: { 'en-GB': { translation: english } },
      interpolation: { escapeValue: false },
      initAsync: false,
    });
});

function openMenu(
  device: string | null,
  onUnlink: ((alsoPhone: boolean) => void) | null,
  copy: { on: boolean | null; set: (on: boolean) => void } = { on: true, set: jest.fn() },
  connected = true
) {
  const view = renderConnect(
    <AccountMenu
      phone={device ?? 'Your phone'}
      device={device}
      onLanguage={jest.fn()}
      theme="system"
      onTheme={jest.fn()}
      shortcuts
      onShortcuts={jest.fn()}
      onRetry={null}
      keepCopy={copy.on}
      onKeepCopy={copy.set}
      connected={connected}
      onUnlink={onUnlink}
    />
  );
  fireEvent.click(document.getElementById('account-button') as HTMLElement);
  return view;
}

describe('the account menu unlink', () => {
  it('asks first, naming the phone, and calls nothing until its own Unlink is pressed', async () => {
    const onUnlink = jest.fn();
    openMenu(PHONE, onUnlink);
    fireEvent.click(document.querySelector('#account-menu #forget') as HTMLElement);

    expect(document.getElementById('account-menu')).toBeNull();
    const dialog = await screen.findByRole('dialog', {
      name: `Unlink this browser from ${PHONE}?`,
    });
    expect(within(dialog).getByText(/new scan from Veloq on your phone/)).not.toBeNull();
    expect(within(dialog).getByText(/Nothing on your phone is deleted/)).not.toBeNull();
    expect(onUnlink).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Unlink' }));
    expect(onUnlink).toHaveBeenCalledTimes(1);
    expect(onUnlink).toHaveBeenCalledWith(false);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('offers to remove the browser from the phone, unticked, and passes the choice on', async () => {
    const onUnlink = jest.fn();
    openMenu(PHONE, onUnlink);
    fireEvent.click(document.querySelector('#account-menu #forget') as HTMLElement);
    const dialog = await screen.findByRole('dialog');
    const box = within(dialog).getByRole('checkbox', {
      name: 'Also remove this browser from the phone',
    }) as HTMLInputElement;
    expect(box.checked).toBe(false);
    fireEvent.click(box);
    expect(box.checked).toBe(true);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Unlink' }));
    expect(onUnlink).toHaveBeenCalledWith(true);
  });

  it('opens unticked again after a cancelled tick', async () => {
    openMenu(PHONE, jest.fn());
    fireEvent.click(document.querySelector('#account-menu #forget') as HTMLElement);
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('checkbox'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(document.getElementById('account-button') as HTMLElement);
    fireEvent.click(document.querySelector('#account-menu #forget') as HTMLElement);
    const again = await screen.findByRole('dialog');
    expect((within(again).getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
  });

  it('says the phone cannot be asked when it is not connected, and unlinks this browser only', async () => {
    const onUnlink = jest.fn();
    openMenu(PHONE, onUnlink, undefined, false);
    fireEvent.click(document.querySelector('#account-menu #forget') as HTMLElement);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByRole('checkbox')).toBeNull();
    expect(within(dialog).getByText(/cannot be asked now/)).not.toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Unlink' }));
    expect(onUnlink).toHaveBeenCalledWith(false);
  });

  it('leaves the link intact on Cancel and on Escape', async () => {
    const onUnlink = jest.fn();
    openMenu(PHONE, onUnlink);
    fireEvent.click(document.querySelector('#account-menu #forget') as HTMLElement);
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() =>
      expect(document.activeElement).toBe(document.getElementById('account-button'))
    );

    fireEvent.click(document.getElementById('account-button') as HTMLElement);
    fireEvent.click(document.querySelector('#account-menu #forget') as HTMLElement);
    const again = await screen.findByRole('dialog');
    fireEvent.keyDown(again, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    expect(onUnlink).not.toHaveBeenCalled();
  });

  vaultIt('asks without a phone name while the phone has not answered', async () => {
    openMenu(null, jest.fn());
    fireEvent.click(document.querySelector('#account-menu #forget') as HTMLElement);
    await screen.findByRole('dialog', { name: 'Unlink this browser?' });
  });

  vaultIt('draws no unlink while there is nothing to unlink', () => {
    openMenu(PHONE, null);
    expect(document.querySelector('#account-menu #forget')).toBeNull();
  });
});

describe('the keep-a-copy switch in the account menu', () => {
  vaultIt('is on by default, says what is kept, and reports a change', () => {
    const set = jest.fn();
    openMenu('Pixel', jest.fn(), { on: true, set });
    const box = screen.getByLabelText('Keep a copy on this computer') as HTMLInputElement;
    expect(box.checked).toBe(true);
    expect(screen.getByText(/keeps a sealed copy of your library on this computer/)).toBeTruthy();
    fireEvent.click(box);
    expect(set).toHaveBeenCalledWith(false);
  });

  vaultIt('is absent while there is no link', () => {
    openMenu(null, null, { on: null, set: jest.fn() });
    expect(screen.queryByLabelText('Keep a copy on this computer')).toBeNull();
  });

  vaultIt('gives a different footer line once the copy is switched off', () => {
    const footerWith = (on: boolean) => {
      const { unmount } = openMenu('Pixel', jest.fn(), { on, set: jest.fn() });
      const notes = Array.from(document.querySelectorAll('#account-menu .note'));
      const footer = notes.at(-1)?.textContent ?? null;
      unmount();
      return footer;
    };

    const kept = footerWith(true);
    const notKept = footerWith(false);
    expect(kept).not.toBeNull();
    expect(notKept).not.toBeNull();
    expect(notKept).not.toBe(kept);
  });

  vaultIt('shows the pairing page footer while pairing, the line for a copy kept', () => {
    const { unmount } = renderConnect(
      <PairPane state={{ name: 'unpaired', notice: undefined } as never} code={null} view="scan" />
    );
    const pairingFooter = document.querySelector('#pair .pair-data')?.textContent ?? null;
    unmount();

    const { unmount: unmountMenu } = openMenu(null, null, { on: null, set: jest.fn() });
    const menuFooter =
      Array.from(document.querySelectorAll('#account-menu .note')).at(-1)?.textContent ?? null;
    unmountMenu();

    expect(pairingFooter).not.toBeNull();
    expect(menuFooter).toBe(pairingFooter);
  });
});
