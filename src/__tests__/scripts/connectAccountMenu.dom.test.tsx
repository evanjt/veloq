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

function openMenu(device: string | null, onUnlink: (() => void) | null) {
  renderConnect(
    <AccountMenu
      phone={device ?? 'Your phone'}
      device={device}
      onLanguage={jest.fn()}
      theme="system"
      onTheme={jest.fn()}
      shortcuts
      onShortcuts={jest.fn()}
      onRetry={null}
      onUnlink={onUnlink}
    />
  );
  fireEvent.click(document.getElementById('account-button') as HTMLElement);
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
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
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

  it('asks without a phone name while the phone has not answered', async () => {
    openMenu(null, jest.fn());
    fireEvent.click(document.querySelector('#account-menu #forget') as HTMLElement);
    await screen.findByRole('dialog', { name: 'Unlink this browser?' });
  });

  it('draws no unlink while there is nothing to unlink', () => {
    openMenu(PHONE, null);
    expect(document.querySelector('#account-menu #forget')).toBeNull();
  });
});
